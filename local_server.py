#!/usr/bin/env python3
"""《山海字阵》零第三方依赖单端口静态资源 + WebSocket 局域网联机房间服务。

仅使用 Python 3.12 标准库，同时承载：
1. 静态网页资源服务（自动映射 / -> index.html，支持 ?room=xxxx 查询参数）
2. GET /ws 标准 RFC 6455 WebSocket 房间消息转发（join / relay / peer_joined / peer_left）
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import socket
import struct
import urllib.parse
import uuid
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_FRAME_BYTES = 2 * 1024 * 1024  # 2 MiB 单帧安全上限

CONTENT_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/manifest+json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".txt": "text/plain; charset=utf-8",
}


@dataclass(eq=False)
class ClientConn:
    writer: asyncio.StreamWriter
    client_id: str = field(default_factory=lambda: uuid.uuid4().hex[:8])
    room: str | None = None
    write_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def send_frame(self, opcode: int, payload: bytes) -> bool:
        length = len(payload)
        header = bytearray([0x80 | (opcode & 0x0F)])
        if length < 126:
            header.append(length)
        elif length < 65536:
            header.append(126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(127)
            header.extend(struct.pack("!Q", length))
        try:
            async with self.write_lock:
                if self.writer.is_closing():
                    return False
                self.writer.write(header)
                if payload:
                    self.writer.write(payload)
                await self.writer.drain()
            return True
        except (ConnectionError, OSError, asyncio.CancelledError):
            return False

    async def send_json(self, obj: dict) -> bool:
        raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return await self.send_frame(0x1, raw)

    async def send_text(self, text: str) -> bool:
        return await self.send_frame(0x1, text.encode("utf-8"))


class RoomHub:
    def __init__(self) -> None:
        self.rooms: dict[str, set[ClientConn]] = {}

    async def join(self, conn: ClientConn, room: str, client_id: str | None = None) -> None:
        room = str(room).strip()[:32]
        if not room:
            return
        if client_id:
            conn.client_id = str(client_id).strip()[:48] or conn.client_id
        if conn.room and conn.room != room:
            await self.leave(conn)
        peers_set = self.rooms.setdefault(room, set())
        already_in = conn in peers_set
        peers_set.add(conn)
        conn.room = room
        peer_count = len(peers_set)

        await conn.send_json({
            "type": "joined",
            "room": room,
            "clientId": conn.client_id,
            "peers": peer_count,
        })
        if not already_in:
            notice = {
                "type": "peer_joined",
                "room": room,
                "clientId": conn.client_id,
                "peers": peer_count,
            }
            await asyncio.gather(
                *(peer.send_json(notice) for peer in list(peers_set) if peer is not conn),
                return_exceptions=True,
            )

    async def relay(self, conn: ClientConn, raw_text: str, msg: dict) -> None:
        room = str(msg.get("room") or conn.room or "").strip()
        if not room:
            return
        if conn.room != room:
            await self.join(conn, room, msg.get("clientId"))
        peers_set = self.rooms.get(room)
        if not peers_set:
            return
        out_text = json.dumps(
            {
                "type": "relay",
                "room": room,
                "clientId": msg.get("clientId") or conn.client_id,
                "payload": msg.get("payload"),
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        await asyncio.gather(
            *(peer.send_text(out_text) for peer in list(peers_set) if peer is not conn),
            return_exceptions=True,
        )

    async def leave(self, conn: ClientConn) -> None:
        room = conn.room
        conn.room = None
        if not room:
            return
        peers_set = self.rooms.get(room)
        if not peers_set:
            return
        peers_set.discard(conn)
        remaining = len(peers_set)
        if remaining == 0:
            self.rooms.pop(room, None)
            return
        notice = {
            "type": "peer_left",
            "room": room,
            "clientId": conn.client_id,
            "peers": remaining,
        }
        await asyncio.gather(
            *(peer.send_json(notice) for peer in list(peers_set)),
            return_exceptions=True,
        )


def guess_content_type(file_path: Path) -> str:
    ext = file_path.suffix.lower()
    if ext in CONTENT_TYPES:
        return CONTENT_TYPES[ext]
    guessed, _ = mimetypes.guess_type(str(file_path))
    return guessed or "application/octet-stream"


def detect_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    return "127.0.0.1"


async def read_http_request(reader: asyncio.StreamReader) -> tuple[str, str, dict[str, str]] | None:
    try:
        raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=15.0)
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ConnectionError):
        return None
    lines = raw_head.decode("iso-8859-1", errors="replace").split("\r\n")
    if not lines or not lines[0]:
        return None
    parts = lines[0].split(" ")
    if len(parts) < 2:
        return None
    method, target = parts[0].upper(), parts[1]
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return method, target, headers


async def serve_static(writer: asyncio.StreamWriter, method: str, target: str) -> None:
    if method not in ("GET", "HEAD"):
        resp = b"HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        writer.write(resp)
        await writer.drain()
        return

    parsed = urllib.parse.urlsplit(target)
    rel_path = urllib.parse.unquote(parsed.path or "/")
    if rel_path in ("", "/"):
        rel_path = "/index.html"

    candidate = (BASE_DIR / rel_path.lstrip("/")).resolve()
    if not candidate.is_relative_to(BASE_DIR) or not candidate.is_file():
        body = "404 Not Found\n".encode("utf-8")
        head = (
            "HTTP/1.1 404 Not Found\r\n"
            "Content-Type: text/plain; charset=utf-8\r\n"
            f"Content-Length: {len(body)}\r\n"
            "Connection: close\r\n\r\n"
        ).encode("ascii")
        writer.write(head + (b"" if method == "HEAD" else body))
        await writer.drain()
        return

    data = candidate.read_bytes()
    ctype = guess_content_type(candidate)
    head = (
        "HTTP/1.1 200 OK\r\n"
        f"Content-Type: {ctype}\r\n"
        f"Content-Length: {len(data)}\r\n"
        "Cache-Control: no-cache\r\n"
        "Access-Control-Allow-Origin: *\r\n"
        "Connection: close\r\n\r\n"
    ).encode("ascii")
    writer.write(head)
    if method == "GET":
        writer.write(data)
    await writer.drain()


async def read_ws_frame(reader: asyncio.StreamReader) -> tuple[bool, int, bytes]:
    b0, b1 = await reader.readexactly(2)
    fin = bool(b0 & 0x80)
    opcode = b0 & 0x0F
    masked = bool(b1 & 0x80)
    length = b1 & 0x7F
    if length == 126:
        (length,) = struct.unpack("!H", await reader.readexactly(2))
    elif length == 127:
        (length,) = struct.unpack("!Q", await reader.readexactly(8))
    if length > MAX_FRAME_BYTES:
        raise ValueError(f"Frame too large: {length}")
    mask_key = await reader.readexactly(4) if masked else b""
    raw = bytearray(await reader.readexactly(length)) if length else bytearray()
    if masked and raw:
        for i in range(length):
            raw[i] ^= mask_key[i & 3]
    return fin, opcode, bytes(raw)


async def handle_websocket(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    headers: dict[str, str],
    hub: RoomHub,
) -> None:
    ws_key = headers.get("sec-websocket-key", "")
    if not ws_key:
        writer.write(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        await writer.drain()
        return

    accept_val = base64.b64encode(hashlib.sha1((ws_key + WS_GUID).encode("ascii")).digest()).decode("ascii")
    handshake = (
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept_val}\r\n\r\n"
    ).encode("ascii")
    writer.write(handshake)
    await writer.drain()

    conn = ClientConn(writer=writer)
    frag_opcode: int | None = None
    frag_buf = bytearray()

    try:
        while True:
            fin, opcode, payload = await read_ws_frame(reader)

            if opcode == 0x8:
                await conn.send_frame(0x8, payload[:2] if len(payload) >= 2 else b"")
                break
            if opcode == 0x9:
                await conn.send_frame(0xA, payload[:125])
                continue
            if opcode == 0xA:
                continue

            if opcode in (0x1, 0x2):
                if fin:
                    msg_opcode = opcode
                    msg_bytes = payload
                else:
                    frag_opcode = opcode
                    frag_buf.clear()
                    frag_buf.extend(payload)
                    continue
            elif opcode == 0x0 and frag_opcode is not None:
                frag_buf.extend(payload)
                if len(frag_buf) > MAX_FRAME_BYTES:
                    break
                if not fin:
                    continue
                msg_opcode = frag_opcode
                msg_bytes = bytes(frag_buf)
                frag_opcode = None
                frag_buf.clear()
            else:
                continue

            if msg_opcode != 0x1:
                continue

            text = msg_bytes.decode("utf-8", errors="replace")
            try:
                msg = json.loads(text)
            except json.JSONDecodeError:
                continue
            if not isinstance(msg, dict):
                continue

            mtype = msg.get("type")
            if mtype == "join":
                await hub.join(conn, str(msg.get("room") or ""), msg.get("clientId"))
            elif mtype == "relay":
                await hub.relay(conn, text, msg)
            elif mtype == "ping":
                await conn.send_json({"type": "pong"})
    except (asyncio.IncompleteReadError, ConnectionError, OSError, ValueError):
        pass
    finally:
        await hub.leave(conn)


async def start_local_server(host: str = "0.0.0.0", port: int = 8765) -> tuple[asyncio.AbstractServer, RoomHub]:
    hub = RoomHub()

    async def on_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            req = await read_http_request(reader)
            if req is None:
                return
            method, target, headers = req
            path_only = urllib.parse.urlsplit(target).path
            is_ws = (
                method == "GET"
                and path_only == "/ws"
                and "websocket" in headers.get("upgrade", "").lower()
            )
            if is_ws:
                await handle_websocket(reader, writer, headers, hub)
            else:
                await serve_static(writer, method, target)
        except Exception:
            pass
        finally:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass

    server = await asyncio.start_server(on_client, host=host, port=port)
    return server, hub


async def main_async(host: str, port: int) -> None:
    server, _ = await start_local_server(host=host, port=port)
    actual_port = server.sockets[0].getsockname()[1] if server.sockets else port
    lan_ip = detect_lan_ip()
    print("=" * 58)
    print("  《山海字阵》本地网页 & 局域网联机服务已启动")
    print("-" * 58)
    print(f"  本机浏览器访问:   http://127.0.0.1:{actual_port}")
    print(f"  同 Wi-Fi 手机访问: http://{lan_ip}:{actual_port}")
    print(f"  局域网联机通道:   ws://{lan_ip}:{actual_port}/ws")
    print("-" * 58)
    print("  提示: 两部手机连同一个 Wi-Fi 或个人热点，打开上方局域网地址即可零延迟对战。")
    print("  按 Ctrl+C 停止服务。")
    print("=" * 58, flush=True)
    async with server:
        await server.serve_forever()


def parse_args() -> argparse.Namespace:
    default_port = int(os.environ.get("PORT", "8765"))
    parser = argparse.ArgumentParser(description="《山海字阵》零依赖静态网页与局域网 WebSocket 联机服务")
    parser.add_argument("--host", default="0.0.0.0", help="监听地址（默认 0.0.0.0）")
    parser.add_argument("--port", type=int, default=default_port, help="监听端口（默认 8765，也可通过 PORT 环境变量设置）")
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    try:
        asyncio.run(main_async(args.host, args.port))
    except KeyboardInterrupt:
        print("\n已停止《山海字阵》本地服务。")

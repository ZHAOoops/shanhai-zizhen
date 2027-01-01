(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  const PUBLIC_MQTT_BROKERS = [
    { name: 'EMQX 极速通道', url: 'wss://broker.emqx.io:8084/mqtt' },
    { name: 'HiveMQ 备用通道', url: 'wss://broker.hivemq.com:8884/mqtt' },
    { name: 'Mosquitto 备用通道', url: 'wss://test.mosquitto.org:8081' }
  ];

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function encodeVarint(len) {
    const out = [];
    let x = len >>> 0;
    do {
      let digit = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) digit |= 0x80;
      out.push(digit);
    } while (x > 0);
    return out;
  }

  function encodeUtf8Field(str) {
    const bytes = enc.encode(str);
    const out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }

  function concatBytes(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const res = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      res.set(a, off);
      off += a.length;
    }
    return res;
  }

  function buildMqttConnect(clientId) {
    const proto = encodeUtf8Field('MQTT');
    const levelAndFlags = new Uint8Array([
      0x04, // MQTT 3.1.1
      0x02, // Clean Session
      0x00, 0x28 // Keepalive 40s
    ]);
    const cid = encodeUtf8Field(clientId);
    const body = concatBytes([proto, levelAndFlags, cid]);
    const header = new Uint8Array([0x10, ...encodeVarint(body.length)]);
    return concatBytes([header, body]);
  }

  function buildMqttSubscribe(packetId, topic) {
    const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
    const top = encodeUtf8Field(topic);
    const qos = new Uint8Array([0x00]);
    const body = concatBytes([pid, top, qos]);
    const header = new Uint8Array([0x82, ...encodeVarint(body.length)]);
    return concatBytes([header, body]);
  }

  function buildMqttPublish(topic, jsonStr) {
    const top = encodeUtf8Field(topic);
    const payload = enc.encode(jsonStr);
    const body = concatBytes([top, payload]);
    const header = new Uint8Array([0x30, ...encodeVarint(body.length)]);
    return concatBytes([header, body]);
  }

  class RoomTransport {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.clientId = 'shz_' + Math.random().toString(36).slice(2, 10);
      this.room = null;
      this.ws = null;
      this.mode = null; // 'lan' | 'mqtt'
      this.connected = false;
      this.closedByUser = false;
      this.rxBuf = new Uint8Array(0);
      this.pingTimer = null;
      this.reconnectTimer = null;
      this.brokerIdx = 0;
      this.seenIds = new Set();
      this.msgSeq = 0;
    }

    _shouldTryLan() {
      if (typeof location === 'undefined') return false;
      if (!location.protocol.startsWith('http')) return false;
      const h = location.hostname;
      return (
        h === 'localhost' ||
        h === '127.0.0.1' ||
        h.startsWith('192.168.') ||
        h.startsWith('10.') ||
        /^172[.](1[6-9]|2[0-9]|3[0-1])[.]/.test(h)
      );
    }

    connect(roomCode) {
      this.disconnect(true);
      this.closedByUser = false;
      this.room = String(roomCode).trim();
      if (this._shouldTryLan()) {
        this._tryLanConnect();
      } else {
        this._tryMqttConnect(0);
      }
    }

    _notifyStatus(state, detail) {
      if (this.cb.onStatus) this.cb.onStatus(state, detail);
    }

    _tryLanConnect() {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = proto + '//' + location.host + '/ws';
      this._notifyStatus('connecting', '正在尝试局域网直连…');
      let settled = false;
      let ws;
      try {
        ws = new WebSocket(url);
      } catch (_) {
        this._tryMqttConnect(0);
        return;
      }
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch (_) {}
          this._tryMqttConnect(0);
        }
      }, 1300);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.ws = ws;
        this.mode = 'lan';
        this.connected = true;
        ws.send(JSON.stringify({ type: 'join', room: this.room, clientId: this.clientId }));
        this._notifyStatus('connected', '局域网零延迟通道');
        if (this.cb.onOpen) this.cb.onOpen();
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'relay' && msg.clientId !== this.clientId && msg.payload) {
            this._deliverPayload(msg.payload);
          } else if (msg.type === 'peer_left' && this.cb.onPeerLeft) {
            this.cb.onPeerLeft(msg.clientId);
          }
        } catch (_) {}
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this._tryMqttConnect(0);
        }
      };

      ws.onclose = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this._tryMqttConnect(0);
          return;
        }
        if (this.mode === 'lan') {
          this.connected = false;
          if (!this.closedByUser) this._scheduleReconnect();
        }
      };
    }

    _tryMqttConnect(idx) {
      if (this.closedByUser) return;
      this.brokerIdx = idx % PUBLIC_MQTT_BROKERS.length;
      const broker = PUBLIC_MQTT_BROKERS[this.brokerIdx];
      this._notifyStatus('connecting', '正在连接 ' + broker.name + '…');

      let settled = false;
      let ws;
      try {
        ws = new WebSocket(broker.url, 'mqtt');
        ws.binaryType = 'arraybuffer';
      } catch (_) {
        this._nextBroker();
        return;
      }

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch (_) {}
          this._nextBroker();
        }
      }, 4800);

      ws.onopen = () => {
        this.rxBuf = new Uint8Array(0);
        ws.send(buildMqttConnect(this.clientId + '_' + Math.floor(Math.random() * 9999)));
      };

      ws.onmessage = (ev) => {
        const chunk = new Uint8Array(ev.data);
        this.rxBuf = concatBytes([this.rxBuf, chunk]);
        this._parseMqttFrames(ws, broker, () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
          }
        });
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          try { ws.close(); } catch (_) {}
          this._nextBroker();
        }
      };

      ws.onclose = () => {
        this._stopPing();
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          this._nextBroker();
          return;
        }
        this.connected = false;
        if (!this.closedByUser) {
          this._notifyStatus('reconnecting', '连接中断，正在自动重连…');
          this._scheduleReconnect();
        }
      };

      this.ws = ws;
      this.mode = 'mqtt';
    }

    _nextBroker() {
      if (this.closedByUser) return;
      const next = (this.brokerIdx + 1) % PUBLIC_MQTT_BROKERS.length;
      this.reconnectTimer = setTimeout(() => this._tryMqttConnect(next), 350);
    }

    _scheduleReconnect() {
      if (this.closedByUser) return;
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        if (!this.closedByUser && this.room) {
          this._tryMqttConnect(this.brokerIdx);
        }
      }, 600);
    }

    _topic() {
      return 'shanhai_zizhen_v1/room/' + this.room;
    }

    _parseMqttFrames(ws, broker, markSettled) {
      while (this.rxBuf.length >= 2) {
        const byte1 = this.rxBuf[0];
        const pktType = byte1 >> 4;
        let mult = 1;
        let remLen = 0;
        let offset = 1;
        let validVarint = false;

        while (offset < this.rxBuf.length && offset <= 4) {
          const b = this.rxBuf[offset++];
          remLen += (b & 0x7f) * mult;
          if ((b & 0x80) === 0) {
            validVarint = true;
            break;
          }
          mult *= 128;
        }

        if (!validVarint) {
          if (this.rxBuf.length > 5) {
            this.rxBuf = new Uint8Array(0);
          }
          return;
        }

        const totalFrameLen = offset + remLen;
        if (this.rxBuf.length < totalFrameLen) {
          return; // wait for more bytes
        }

        const body = this.rxBuf.slice(offset, totalFrameLen);
        this.rxBuf = this.rxBuf.slice(totalFrameLen);

        if (pktType === 2) {
          // CONNACK
          if (body.length >= 2 && body[1] === 0) {
            ws.send(buildMqttSubscribe(1, this._topic()));
          } else {
            try { ws.close(); } catch (_) {}
          }
        } else if (pktType === 9) {
          // SUBACK -> Ready!
          markSettled();
          this.connected = true;
          this._startPing(ws);
          this._notifyStatus('connected', broker.name);
          if (this.cb.onOpen) this.cb.onOpen();
        } else if (pktType === 3) {
          // PUBLISH
          if (body.length >= 2) {
            const topLen = (body[0] << 8) | body[1];
            let payOffset = 2 + topLen;
            const qos = (byte1 >> 1) & 0x03;
            if (qos > 0) payOffset += 2;
            if (payOffset <= body.length) {
              const jsonStr = dec.decode(body.subarray(payOffset));
              try {
                const env = JSON.parse(jsonStr);
                if (env && env.sender !== this.clientId && env.payload) {
                  this._deliverPayload(env.payload, env.msgId);
                }
              } catch (_) {}
            }
          }
        }
      }
    }

    _deliverPayload(payload, msgId) {
      if (msgId) {
        if (this.seenIds.has(msgId)) return;
        this.seenIds.add(msgId);
        if (this.seenIds.size > 600) {
          const first = this.seenIds.values().next().value;
          this.seenIds.delete(first);
        }
      }
      if (this.cb.onMessage) this.cb.onMessage(payload);
    }

    _startPing(ws) {
      this._stopPing();
      this.pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(new Uint8Array([0xc0, 0x00])); // PINGREQ
          } catch (_) {}
        }
      }, 20000);
    }

    _stopPing() {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    }

    send(payload, reliable) {
      if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
      const msgId = reliable ? (this.clientId + '_' + (++this.msgSeq)) : null;

      const doSend = () => {
        if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        try {
          if (this.mode === 'lan') {
            this.ws.send(JSON.stringify({
              type: 'relay',
              room: this.room,
              clientId: this.clientId,
              payload: Object.assign({ _mid: msgId }, payload)
            }));
          } else {
            const env = JSON.stringify({
              sender: this.clientId,
              msgId,
              payload
            });
            this.ws.send(buildMqttPublish(this._topic(), env));
          }
        } catch (_) {}
      };

      doSend();
      // Duplicate critical events once after 240ms to mask mobile packet hiccups
      if (reliable) {
        setTimeout(doSend, 240);
      }
      return true;
    }

    disconnect(silent) {
      this.closedByUser = true;
      this.connected = false;
      this._stopPing();
      clearTimeout(this.reconnectTimer);
      if (this.ws) {
        try {
          if (this.mode === 'mqtt' && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(new Uint8Array([0xe0, 0x00])); // DISCONNECT
          }
          this.ws.close();
        } catch (_) {}
        this.ws = null;
      }
      if (!silent) this._notifyStatus('disconnected', '已断开房间');
    }
  }

  SHZ.RoomTransport = RoomTransport;
})(window);

(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  const FONT_SERIF = '"STKaiti", "KaiTi", "Kaiti SC", "Songti SC", "Noto Serif SC", "SimSun", serif';
  const FONT_UI = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r, fillStyle) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }

  function strokeRoundRect(ctx, x, y, w, h, r, strokeStyle, lineWidth) {
    roundRectPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth || 1;
    ctx.stroke();
  }

  class BattleRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.dpr = 1;
      this.w = 390;
      this.h = 760;
      this.layout = null;
      this.time = 0;

      // Hit zones updated on every layout/render
      this.hitZones = {
        bench: [],
        recycle: null,
        summon: null,
        activeTalisman: null,
        passiveTalisman: null,
        modifierPill: null,
        emoteBtn: null,
        guideBtn: null,
        muteBtn: null,
        exitBtn: null,
        roomPill: null
      };
    }

    resize(viewW, viewH, safeTop, safeBottom) {
      this.dpr = Math.min(global.devicePixelRatio || 1, 2.5);
      this.w = Math.max(300, Math.floor(viewW));
      this.h = Math.max(500, Math.floor(viewH));
      this.canvas.width = Math.floor(this.w * this.dpr);
      this.canvas.height = Math.floor(this.h * this.dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      this._computeLayout(safeTop || 0, safeBottom || 0);
    }

    _computeLayout(safeTop, safeBottom) {
      const W = this.w;
      const H = this.h;
      const padX = Math.max(8, Math.round(W * 0.025));
      const topY = Math.max(6, safeTop + 4);
      const botPad = Math.max(8, safeBottom + 6);

      const topBarH = 34;
      const centerBarH = 30;
      const selfHudH = 26;
      const dockH = H < 640 ? 114 : 126;

      const usableForBoards = Math.max(260, H - topY - topBarH - centerBarH - selfHudH - dockH - botPad - 14);

      // Allocate ~33% of board space to opponent mirror, ~67% to player interactive board
      const oppTargetH = Math.max(106, Math.floor(usableForBoards * 0.34));
      const oppHeaderH = 20;
      const oppCell = Math.floor(Math.min((W - padX * 2 - 92) / SHZ.GRID_COLS, (oppTargetH - oppHeaderH) / SHZ.GRID_ROWS));
      const oppGridW = oppCell * SHZ.GRID_COLS;
      const oppGridH = oppCell * SHZ.GRID_ROWS;
      const oppHeaderY = topY + topBarH + 4;
      const oppGridY = oppHeaderY + oppHeaderH + 2;
      const oppGridX = padX + 4; // Leave right side of upper area for opponent info card!

      const centerY = oppGridY + oppGridH + 5;
      const selfHudY = centerY + centerBarH + 4;

      const availSelfGridH = Math.max(150, H - botPad - dockH - selfHudY - selfHudH - 6);
      const selfCell = Math.floor(Math.min((W - padX * 2) / SHZ.GRID_COLS, availSelfGridH / SHZ.GRID_ROWS));
      const selfGridW = selfCell * SHZ.GRID_COLS;
      const selfGridH = selfCell * SHZ.GRID_ROWS;
      const selfGridX = Math.floor((W - selfGridW) * 0.5);
      const selfGridY = selfHudY + selfHudH + 2;

      const dockY = selfGridY + selfGridH + 6;
      const benchRowH = H < 640 ? 54 : 60;
      const actionRowY = dockY + benchRowH + 6;
      const actionRowH = H < 640 ? 48 : 54;

      this.layout = {
        W,
        H,
        padX,
        topBar: { x: padX, y: topY, w: W - padX * 2, h: topBarH },
        oppHeader: { x: padX, y: oppHeaderY, w: W - padX * 2, h: oppHeaderH },
        oppGrid: { x: oppGridX, y: oppGridY, w: oppGridW, h: oppGridH, cell: oppCell },
        oppSidePanel: {
          x: oppGridX + oppGridW + 8,
          y: oppGridY,
          w: Math.max(74, W - padX - (oppGridX + oppGridW + 8)),
          h: oppGridH
        },
        centerBar: { x: padX, y: centerY, w: W - padX * 2, h: centerBarH },
        selfHud: { x: selfGridX, y: selfHudY, w: selfGridW, h: selfHudH },
        selfGrid: { x: selfGridX, y: selfGridY, w: selfGridW, h: selfGridH, cell: selfCell },
        benchBar: { x: selfGridX, y: dockY, w: selfGridW, h: benchRowH },
        actionBar: { x: selfGridX, y: actionRowY, w: selfGridW, h: actionRowH }
      };
    }

    pointToSelfCell(px, py) {
      if (!this.layout) return null;
      const g = this.layout.selfGrid;
      if (px < g.x || px >= g.x + g.w || py < g.y || py >= g.y + g.h) return null;
      return {
        col: Math.min(SHZ.GRID_COLS - 1, Math.max(0, Math.floor((px - g.x) / g.cell))),
        row: Math.min(SHZ.GRID_ROWS - 1, Math.max(0, Math.floor((py - g.y) / g.cell)))
      };
    }

    pointToOppCell(px, py) {
      if (!this.layout) return null;
      const g = this.layout.oppGrid;
      if (px < g.x || px >= g.x + g.w || py < g.y || py >= g.y + g.h) return null;
      return {
        col: Math.min(SHZ.GRID_COLS - 1, Math.max(0, Math.floor((px - g.x) / g.cell))),
        row: Math.min(SHZ.GRID_ROWS - 1, Math.max(0, Math.floor((py - g.y) / g.cell)))
      };
    }

    hitTest(px, py) {
      const hz = this.hitZones;
      const inside = (r) => r && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;

      if (inside(hz.exitBtn)) return { kind: 'exit' };
      if (inside(hz.roomPill)) return { kind: 'room_copy' };
      if (inside(hz.guideBtn)) return { kind: 'guide' };
      if (inside(hz.muteBtn)) return { kind: 'mute' };
      if (inside(hz.emoteBtn)) return { kind: 'emote' };
      if (inside(hz.modifierPill)) return { kind: 'modifier_info' };
      if (inside(hz.summon)) return { kind: 'summon' };
      if (inside(hz.activeTalisman)) return { kind: 'active_talisman' };
      if (inside(hz.passiveTalisman)) return { kind: 'passive_talisman' };
      if (inside(hz.recycle)) return { kind: 'recycle' };

      for (let i = 0; i < hz.bench.length; i++) {
        if (inside(hz.bench[i])) return { kind: 'bench', index: i };
      }

      const selfCell = this.pointToSelfCell(px, py);
      if (selfCell) return { kind: 'self_cell', col: selfCell.col, row: selfCell.row };

      const oppCell = this.pointToOppCell(px, py);
      if (oppCell) return { kind: 'opp_cell', col: oppCell.col, row: oppCell.row };

      return null;
    }

    render(state) {
      if (!this.layout) this._computeLayout(0, 0);
      this.time = performance.now() * 0.001;
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      this._drawBackground(ctx, state);
      this._drawTopBar(ctx, state);
      this._drawOpponentSection(ctx, state);
      this._drawCenterBar(ctx, state);
      this._drawPlayerHud(ctx, state);
      this._drawPlayerBoard(ctx, state);
      this._drawBenchAndDock(ctx, state);
      this._drawSelectionAndDragOverlay(ctx, state);
      this._drawFloatingToastAndEmotes(ctx, state);

      ctx.restore();
    }

    _drawBackground(ctx, state) {
      const { W, H } = this.layout;
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#12161f');
      grad.addColorStop(0.45, '#181e29');
      grad.addColorStop(1, '#11151d');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Subtle classical cloud/grid watermark lines
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.04)';
      ctx.lineWidth = 1;
      for (let y = 36; y < H; y += 44) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
    }

    _drawTopBar(ctx, state) {
      const tb = this.layout.topBar;
      // Exit button
      const exitRect = { x: tb.x, y: tb.y + 2, w: 52, h: tb.h - 4 };
      this.hitZones.exitBtn = exitRect;
      fillRoundRect(ctx, exitRect.x, exitRect.y, exitRect.w, exitRect.h, 8, 'rgba(255,255,255,0.08)');
      strokeRoundRect(ctx, exitRect.x, exitRect.y, exitRect.w, exitRect.h, 8, 'rgba(255,255,255,0.16)', 1);
      ctx.fillStyle = '#dfe6e9';
      ctx.font = '600 12px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('← 大厅', exitRect.x + exitRect.w * 0.5, exitRect.y + exitRect.h * 0.5);

      // Right buttons: Mute & Guide
      const muteRect = { x: tb.x + tb.w - 34, y: tb.y + 2, w: 34, h: tb.h - 4 };
      const guideRect = { x: muteRect.x - 58, y: tb.y + 2, w: 52, h: tb.h - 4 };
      this.hitZones.muteBtn = muteRect;
      this.hitZones.guideBtn = guideRect;

      fillRoundRect(ctx, guideRect.x, guideRect.y, guideRect.w, guideRect.h, 8, 'rgba(241, 196, 15, 0.14)');
      strokeRoundRect(ctx, guideRect.x, guideRect.y, guideRect.w, guideRect.h, 8, 'rgba(241, 196, 15, 0.38)', 1);
      ctx.fillStyle = '#f9e79f';
      ctx.font = '600 12px ' + FONT_UI;
      ctx.fillText('📜图鉴', guideRect.x + guideRect.w * 0.5, guideRect.y + guideRect.h * 0.5);

      fillRoundRect(ctx, muteRect.x, muteRect.y, muteRect.w, muteRect.h, 8, 'rgba(255,255,255,0.08)');
      ctx.fillStyle = SHZ.sfx.muted ? '#95a5a6' : '#f1c40f';
      ctx.font = '14px ' + FONT_UI;
      ctx.fillText(SHZ.sfx.muted ? '🔇' : '🔊', muteRect.x + muteRect.w * 0.5, muteRect.y + muteRect.h * 0.5);

      // Center Room / Mode Pill
      const pillX = exitRect.x + exitRect.w + 6;
      const pillW = Math.max(90, guideRect.x - pillX - 6);
      const pillRect = { x: pillX, y: tb.y + 2, w: pillW, h: tb.h - 4 };
      this.hitZones.roomPill = pillRect;
      fillRoundRect(ctx, pillRect.x, pillRect.y, pillRect.w, pillRect.h, 8, 'rgba(255,255,255,0.06)');

      let statusDot = '#2ecc71';
      let label = '单人陪练 · ' + state.setup.map.name;
      if (state.mode === 'pvp') {
        if (state.netState === 'connected') statusDot = '#2ecc71';
        else if (state.netState === 'reconnecting' || state.netState === 'connecting') statusDot = '#f39c12';
        else statusDot = '#e74c3c';
        label = '房号 ' + state.roomCode + ' · ' + (state.peerOnline ? '好友在线(点此复制)' : '等待重连');
      }

      ctx.beginPath();
      ctx.arc(pillRect.x + 12, pillRect.y + pillRect.h * 0.5, 4, 0, Math.PI * 2);
      ctx.fillStyle = statusDot;
      ctx.fill();

      ctx.fillStyle = '#ecf0f1';
      ctx.font = '600 11.5px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.fillText(label, pillRect.x + 21, pillRect.y + pillRect.h * 0.5, pillRect.w - 26);
    }

    _drawOpponentSection(ctx, state) {
      const oh = this.layout.oppHeader;
      const og = this.layout.oppGrid;
      const sp = this.layout.oppSidePanel;
      const snap = state.oppSnapshot;

      // Opponent header strip
      ctx.fillStyle = '#b2bec3';
      ctx.font = '600 11.5px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const oppTitle = state.mode === 'pvp' ? '对手阵地 · 真人实时镜像' : ('对手阵地 · ' + state.aiLabel);
      ctx.fillText(oppTitle, og.x, oh.y + oh.h * 0.5);

      if (snap) {
        const heartsStr = '❤'.repeat(Math.max(0, snap.hp)) + '♡'.repeat(Math.max(0, (snap.maxHp || 5) - snap.hp));
        ctx.fillStyle = '#ff7675';
        ctx.font = '12px ' + FONT_UI;
        ctx.textAlign = 'right';
        const shieldTxt = snap.shields > 0 ? ' 🛡×' + snap.shields : '';
        ctx.fillText(heartsStr + shieldTxt, og.x + og.w, oh.y + oh.h * 0.5);
      }

      // Opponent mini-grid background
      const map = state.setup.map;
      fillRoundRect(ctx, og.x - 2, og.y - 2, og.w + 4, og.h + 4, 8, '#0f141c');
      const targetHighlight = state.targetingMode === 'enemy_unit';
      strokeRoundRect(
        ctx,
        og.x - 2,
        og.y - 2,
        og.w + 4,
        og.h + 4,
        8,
        targetHighlight ? '#00cec9' : 'rgba(255,255,255,0.14)',
        targetHighlight ? 2.2 : 1
      );

      this._drawRoadLayer(ctx, og, map, true);

      if (snap && snap.grid) {
        // First pass: cells & 1x1 units
        const beastItems = [];
        for (const item of snap.grid) {
          const cx = og.x + item.c * og.cell;
          const cy = og.y + item.r * og.cell;
          if (!item.u) {
            fillRoundRect(ctx, cx + 1, cy + 1, og.cell - 2, og.cell - 2, 3, '#28313b');
          } else {
            fillRoundRect(ctx, cx + 1, cy + 1, og.cell - 2, og.cell - 2, 3, item.f ? 'rgba(241,196,15,0.22)' : 'rgba(255,255,255,0.06)');
          }
          if (item.unit) {
            if (item.unit.t === 'B') {
              beastItems.push(item);
            } else if (item.unit.t === 'b') {
              const def = SHZ.BASE_UNITS[item.unit.id] || { color: '#2c3e50' };
              this._drawMiniTile(ctx, cx + 1.5, cy + 1.5, og.cell - 3, og.cell - 3, item.unit.ch, def.color, item.unit.s, false, item.unit.frz);
            } else if (item.unit.t === 'p') {
              this._drawMiniTile(ctx, cx + 1.5, cy + 1.5, og.cell - 3, og.cell - 3, item.unit.ch, '#8e44ad', 0, true, false);
            }
          }
        }
        // Second pass: 1x2 Beasts on opponent board
        for (const item of beastItems) {
          const bDef = SHZ.BEAST_MAP[item.unit.id];
          if (!bDef) continue;
          const bx = og.x + item.c * og.cell + 1.5;
          const by = og.y + item.r * og.cell + 1.5;
          const bw = og.cell * 2 - 3;
          const bh = og.cell - 3;
          const isGold = bDef.rarity === 'gold';
          fillRoundRect(ctx, bx, by, bw, bh, 4, isGold ? '#5c3d08' : '#3c1e54');
          strokeRoundRect(ctx, bx, by, bw, bh, 4, isGold ? '#f1c40f' : '#bb8fce', 1.4);
          ctx.fillStyle = isGold ? '#ffeaa7' : '#f5eef8';
          ctx.font = 'bold ' + Math.max(9, Math.floor(og.cell * 0.52)) + 'px ' + FONT_SERIF;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(bDef.name, bx + bw * 0.5, by + bh * 0.53);
          if (item.unit.frz) {
            fillRoundRect(ctx, bx, by, bw, bh, 4, 'rgba(129, 236, 236, 0.45)');
          }
          if (targetHighlight) {
            strokeRoundRect(ctx, bx - 1, by - 1, bw + 2, bh + 2, 5, '#00cec9', 1.8);
          }
        }

        // Opponent moving mobs
        if (snap.mobs) {
          for (const m of snap.mobs) {
            const pos = this._interpPathPos(map.path, m.p);
            const mx = og.x + (pos.x + 0.5) * og.cell;
            const my = og.y + (pos.y + 0.5) * og.cell;
            const rad = m.B ? og.cell * 0.46 : og.cell * 0.34;
            ctx.beginPath();
            ctx.arc(mx, my, rad, 0, Math.PI * 2);
            ctx.fillStyle = m.B ? (m.c || '#c0392b') : '#1e272e';
            ctx.fill();
            ctx.strokeStyle = m.B ? '#ffd700' : '#ff7675';
            ctx.lineWidth = m.B ? 1.6 : 1;
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold ' + Math.max(8, Math.floor(rad * 1.25)) + 'px ' + FONT_SERIF;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(m.ch, mx, my + 0.5);

            // Tiny HP bar
            const bw = rad * 1.9;
            ctx.fillStyle = 'rgba(0,0,0,0.65)';
            ctx.fillRect(mx - bw * 0.5, my - rad - 3.5, bw, 2.5);
            ctx.fillStyle = '#ff6b6b';
            ctx.fillRect(mx - bw * 0.5, my - rad - 3.5, bw * (m.hr || 0), 2.5);
          }
        }
      }

      if (targetHighlight) {
        fillRoundRect(ctx, og.x + 8, og.y + 4, og.w - 16, 20, 6, 'rgba(0, 206, 201, 0.88)');
        ctx.fillStyle = '#0b191e';
        ctx.font = 'bold 11px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText('🎯 点击对手异兽冰封（或再点昆仑镜自动索敌）', og.x + og.w * 0.5, og.y + 14);
      }

      // Opponent Right Side Info Card
      fillRoundRect(ctx, sp.x, sp.y, sp.w, sp.h, 8, 'rgba(255,255,255,0.04)');
      strokeRoundRect(ctx, sp.x, sp.y, sp.w, sp.h, 8, 'rgba(255,255,255,0.10)', 1);
      if (snap) {
        const oppAct = SHZ.ACTIVE_TALISMANS.find((t) => t.id === snap.actId);
        const oppPas = SHZ.PASSIVE_TALISMANS.find((t) => t.id === snap.pasId);
        let yy = sp.y + 14;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#95a5a6';
        ctx.font = '10.5px ' + FONT_UI;
        ctx.fillText('对手灵宝', sp.x + 7, yy);
        yy += 16;
        ctx.fillStyle = '#f9e79f';
        ctx.font = 'bold 11.5px ' + FONT_UI;
        ctx.fillText('⚡' + (oppAct ? oppAct.name : '未选'), sp.x + 7, yy, sp.w - 12);
        yy += 15;
        ctx.fillStyle = '#82e0aa';
        ctx.font = '11px ' + FONT_UI;
        ctx.fillText('◈' + (oppPas ? oppPas.name : '未选'), sp.x + 7, yy, sp.w - 12);
        yy += 18;
        ctx.fillStyle = '#dfe6e9';
        ctx.font = '11px ' + FONT_UI;
        ctx.fillText('☯ 灵气 ' + Math.floor(snap.spirit || 0), sp.x + 7, yy, sp.w - 12);
        yy += 15;
        ctx.fillText('⚔ 斩妖 ' + (snap.kills || 0), sp.x + 7, yy, sp.w - 12);
        yy += 15;
        ctx.fillStyle = '#f1c40f';
        ctx.fillText('🐉 异兽 ' + ((snap.beasts && snap.beasts.length) || 0) + ' 尊', sp.x + 7, yy, sp.w - 12);
      }
    }

    _drawCenterBar(ctx, state) {
      const cb = this.layout.centerBar;
      const sim = state.selfSim;

      // Emote button on right
      const emoteRect = { x: cb.x + cb.w - 40, y: cb.y + 1, w: 40, h: cb.h - 2 };
      this.hitZones.emoteBtn = emoteRect;
      fillRoundRect(ctx, emoteRect.x, emoteRect.y, emoteRect.w, emoteRect.h, 7, 'rgba(255,255,255,0.08)');
      strokeRoundRect(ctx, emoteRect.x, emoteRect.y, emoteRect.w, emoteRect.h, 7, 'rgba(255,255,255,0.16)', 1);
      ctx.fillStyle = '#ffeaa7';
      ctx.font = '14px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💬', emoteRect.x + emoteRect.w * 0.5, emoteRect.y + emoteRect.h * 0.5);

      // Wave badge on left
      const waveW = 122;
      const waveRect = { x: cb.x, y: cb.y + 1, w: waveW, h: cb.h - 2 };
      const isBossWave = sim.wave > 0 && sim.wave % 4 === 0;
      fillRoundRect(ctx, waveRect.x, waveRect.y, waveRect.w, waveRect.h, 7, isBossWave ? 'rgba(192, 57, 43, 0.35)' : 'rgba(41, 128, 185, 0.24)');
      strokeRoundRect(ctx, waveRect.x, waveRect.y, waveRect.w, waveRect.h, 7, isBossWave ? '#ff7675' : 'rgba(133,193,233,0.4)', 1);

      const waveCap = state.setup.endless ? '∞' : '16';
      const nextIn = Math.max(0, Math.ceil(sim.nextWaveTime - sim.elapsed));
      const waveLabel = sim.wave === 0
        ? '即将开波 ' + nextIn + 's'
        : ('第 ' + sim.wave + '/' + waveCap + ' 波 · ' + nextIn + 's');
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11.5px ' + FONT_UI;
      ctx.fillText(waveLabel, waveRect.x + waveRect.w * 0.5, waveRect.y + waveRect.h * 0.5);

      // Celestial Modifier pill in center
      const modX = waveRect.x + waveRect.w + 6;
      const modW = Math.max(80, emoteRect.x - modX - 6);
      const modRect = { x: modX, y: cb.y + 1, w: modW, h: cb.h - 2 };
      this.hitZones.modifierPill = modRect;
      fillRoundRect(ctx, modRect.x, modRect.y, modRect.w, modRect.h, 7, 'rgba(155, 89, 182, 0.22)');
      strokeRoundRect(ctx, modRect.x, modRect.y, modRect.w, modRect.h, 7, 'rgba(187, 143, 206, 0.45)', 1);
      ctx.fillStyle = '#f5eef8';
      ctx.font = '600 11px ' + FONT_UI;
      ctx.fillText('☯ 天象·' + state.setup.modifier.name + ' ⓘ', modRect.x + modRect.w * 0.5, modRect.y + modRect.h * 0.5, modRect.w - 10);
    }

    _drawPlayerHud(ctx, state) {
      const sh = this.layout.selfHud;
      const sim = state.selfSim;

      ctx.textBaseline = 'middle';
      const cy = sh.y + sh.h * 0.5;

      // Hearts + Shields
      ctx.textAlign = 'left';
      const hearts = '❤'.repeat(Math.max(0, sim.hp)) + '♡'.repeat(Math.max(0, sim.maxHp - sim.hp));
      ctx.fillStyle = '#ff6b6b';
      ctx.font = 'bold 13px ' + FONT_UI;
      const shieldStr = sim.shields > 0 ? '  🛡护木×' + sim.shields : '';
      ctx.fillText('神木 ' + hearts + shieldStr, sh.x + 2, cy);

      // Spirit energy badge on right
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f9e79f';
      ctx.font = 'bold 13.5px ' + FONT_UI;
      ctx.fillText('☯ 灵气 ' + Math.floor(sim.spirit) + '   ⚔ ' + sim.kills, sh.x + sh.w - 2, cy);
    }

    _drawRoadLayer(ctx, gridRect, map, isMini) {
      const cSize = gridRect.cell;
      const path = map.path;

      // Base ground
      fillRoundRect(ctx, gridRect.x, gridRect.y, gridRect.w, gridRect.h, isMini ? 6 : 10, map.groundColor || '#1b222c');

      // Connected continuous road ribbon
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.beginPath();
      for (let i = 0; i < path.length; i++) {
        const px = gridRect.x + (path[i][0] + 0.5) * cSize;
        const py = gridRect.y + (path[i][1] + 0.5) * cSize;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = map.roadBorder || '#4c7c8c';
      ctx.lineWidth = cSize * 0.88;
      ctx.stroke();

      ctx.strokeStyle = map.roadColor || '#223e4a';
      ctx.lineWidth = cSize * 0.74;
      ctx.stroke();

      // Subtle dashed spirit trail moving toward Sacred Tree
      ctx.setLineDash([Math.max(3, cSize * 0.16), Math.max(4, cSize * 0.22)]);
      ctx.lineDashOffset = -(this.time * (isMini ? 10 : 18));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = Math.max(1, cSize * 0.06);
      ctx.stroke();
      ctx.restore();

      // Demon Portal at path[0]
      const p0 = path[0];
      const sx = gridRect.x + (p0[0] + 0.5) * cSize;
      const sy = gridRect.y + (p0[1] + 0.5) * cSize;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, sy, cSize * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(142, 68, 173, 0.65)';
      ctx.fill();
      ctx.strokeStyle = '#d2b4de';
      ctx.lineWidth = isMini ? 1.2 : 2;
      ctx.stroke();
      ctx.fillStyle = '#fbeee6';
      ctx.font = 'bold ' + Math.max(8, Math.floor(cSize * 0.36)) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('妖', sx, sy + 0.5);
      ctx.restore();

      // Sacred Jianmu Tree at path[last]
      const pEnd = path[path.length - 1];
      const tx = gridRect.x + (pEnd[0] + 0.5) * cSize;
      const ty = gridRect.y + (pEnd[1] + 0.5) * cSize;
      ctx.save();
      ctx.beginPath();
      ctx.arc(tx, ty, cSize * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(39, 174, 96, 0.72)';
      ctx.fill();
      ctx.strokeStyle = '#f1c40f';
      ctx.lineWidth = isMini ? 1.4 : 2.2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.max(9, Math.floor(cSize * 0.38)) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('木', tx, ty + 0.5);
      ctx.restore();
    }

    _drawPlayerBoard(ctx, state) {
      const g = this.layout.selfGrid;
      const sim = state.selfSim;
      const cs = g.cell;

      strokeRoundRect(ctx, g.x - 2, g.y - 2, g.w + 4, g.h + 4, 11, 'rgba(241, 196, 15, 0.25)', 1.5);
      this._drawRoadLayer(ctx, g, state.setup.map, false);

      // Shield ring around Sacred Tree if shields > 0
      if (sim.shields > 0) {
        const pEnd = state.setup.map.path[state.setup.map.path.length - 1];
        const tx = g.x + (pEnd[0] + 0.5) * cs;
        const ty = g.y + (pEnd[1] + 0.5) * cs;
        ctx.save();
        ctx.beginPath();
        ctx.arc(tx, ty, cs * (0.48 + Math.sin(this.time * 4) * 0.03), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(241, 196, 15, 0.78)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
      }

      const activeCard = state.getActiveHeldCard ? state.getActiveHeldCard() : null;
      const isHoldingChisel = activeCard && activeCard.kind === 'tool' && activeCard.unitId === 'chisel';
      const heldBeastChar = activeCard && activeCard.kind === 'beast_part' ? activeCard.char : null;

      // Pass 1: Non-road cells (locked rocks, unlocked plots, fudi, craters)
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = sim.cells[r][c];
          if (cell.isRoad) continue;
          const x = g.x + c * cs;
          const y = g.y + r * cs;

          if (!cell.unlocked) {
            // Mountain rock cell
            fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, '#2c3540');
            fillRoundRect(ctx, x + 3, y + 3, cs - 6, cs - 8, 6, '#394452');
            strokeRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(0,0,0,0.45)', 1);
            // Rock crack glyph
            ctx.fillStyle = 'rgba(255,255,255,0.16)';
            ctx.font = 'bold ' + Math.floor(cs * 0.34) + 'px ' + FONT_SERIF;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('岩', x + cs * 0.5, y + cs * 0.5);

            if (isHoldingChisel) {
              const pulse = 0.45 + 0.35 * Math.sin(this.time * 6);
              strokeRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(241, 196, 15, ' + pulse.toFixed(2) + ')', 2);
            }
          } else {
            // Unlocked plot
            const plotBg = cell.fudi ? 'rgba(241, 196, 15, 0.16)' : 'rgba(255, 255, 255, 0.055)';
            fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, plotBg);
            strokeRoundRect(
              ctx,
              x + 2,
              y + 2,
              cs - 4,
              cs - 4,
              7,
              cell.fudi ? 'rgba(241, 196, 15, 0.65)' : 'rgba(255, 255, 255, 0.12)',
              cell.fudi ? 1.6 : 1
            );

            if (cell.fudi && !cell.unit) {
              ctx.fillStyle = 'rgba(241, 196, 15, 0.42)';
              ctx.font = 'bold ' + Math.floor(cs * 0.34) + 'px ' + FONT_SERIF;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('福', x + cs * 0.5, y + cs * 0.52);
            }

            if (cell.craterTimer > 0) {
              fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(192, 57, 43, 0.38)');
              ctx.fillStyle = '#ff7675';
              ctx.font = 'bold ' + Math.floor(cs * 0.28) + 'px ' + FONT_UI;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('裂' + Math.ceil(cell.craterTimer) + 's', x + cs * 0.5, y + cs * 0.5);
            }

            // Highlight adjacent Beast fusion spot when holding a matching beast_part!
            if (heldBeastChar && !cell.unit && cell.craterTimer <= 0) {
              const fusesLeft = c > 0 && sim.cells[r][c - 1].unit && sim.cells[r][c - 1].unit.type === 'beast_part' &&
                sim._findMatchingBeast(sim.cells[r][c - 1].unit.char, heldBeastChar);
              const fusesRight = c + 1 < SHZ.GRID_COLS && sim.cells[r][c + 1].unit && sim.cells[r][c + 1].unit.type === 'beast_part' &&
                sim._findMatchingBeast(heldBeastChar, sim.cells[r][c + 1].unit.char);
              if (fusesLeft || fusesRight) {
                fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(46, 204, 113, 0.28)');
                strokeRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, '#2ecc71', 2.2);
                ctx.fillStyle = '#abebc6';
                ctx.font = 'bold 11px ' + FONT_UI;
                ctx.textAlign = 'center';
                ctx.fillText('合兽!', x + cs * 0.5, y + cs * 0.5);
              }
            }
          }
        }
      }

      // Pass 2: 1x1 Units & 1x2 Beast Plaques
      const beastsToDraw = [];
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = sim.cells[r][c].unit;
          if (!u || u.type === 'beast_right') continue;
          if (state.drag && state.drag.source === 'board' && state.drag.moved && state.drag.col === c && state.drag.row === r) {
            ctx.globalAlpha = 0.38;
          } else {
            ctx.globalAlpha = 1.0;
          }

          if (u.type === 'beast') {
            beastsToDraw.push(u);
          } else {
            const x = g.x + c * cs + 3;
            const y = g.y + r * cs + 3;
            const sz = cs - 6;
            this._drawBoardUnitTile(ctx, u, x, y, sz, sim, activeCard, state);
          }
          ctx.globalAlpha = 1.0;
        }
      }

      for (const bUnit of beastsToDraw) {
        const isDragged = state.drag && state.drag.source === 'board' && state.drag.moved &&
          state.drag.col === bUnit.col && state.drag.row === bUnit.row;
        ctx.globalAlpha = isDragged ? 0.38 : 1.0;
        const bx = g.x + bUnit.col * cs + 3;
        const by = g.y + bUnit.row * cs + 3;
        this._drawBeastPlaque(ctx, bUnit, bx, by, cs * 2 - 6, cs - 6, sim, activeCard, state);
        ctx.globalAlpha = 1.0;
      }

      // Pass 3: Friendly sweepers (精卫战魂) & Enemies
      for (const sw of sim.sweepers) {
        const pos = this._interpPathPos(state.setup.map.path, sw.pathProgress);
        const sx = g.x + (pos.x + 0.5) * cs;
        const sy = g.y + (pos.y + 0.5) * cs;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, cs * 0.36, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(52, 152, 219, 0.85)';
        ctx.fill();
        ctx.strokeStyle = '#ffeaa7';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold ' + Math.floor(cs * 0.38) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('卫', sx, sy + 1);
        ctx.restore();
      }

      for (const e of sim.enemies) {
        this._drawEnemy(ctx, g, sim, e);
      }

      // Pass 4: Projectiles & FX
      for (const p of sim.projectiles) {
        const x1 = g.x + (p.x1 + 0.5) * cs;
        const y1 = g.y + (p.y1 + 0.5) * cs;
        const x2 = g.x + (p.x2 + 0.5) * cs;
        const y2 = g.y + (p.y2 + 0.5) * cs;
        ctx.save();
        if (p.beam) {
          ctx.strokeStyle = p.color || '#ff9f43';
          ctx.globalAlpha = Math.max(0.1, 1 - p.t);
          ctx.lineWidth = cs * 0.22;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = cs * 0.08;
          ctx.stroke();
        } else {
          const cx = x1 + (x2 - x1) * p.t;
          const cy = y1 + (y2 - y1) * p.t;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(3.5, cs * 0.11), 0, Math.PI * 2);
          ctx.fillStyle = p.color || '#f1c40f';
          ctx.fill();
        }
        ctx.restore();
      }

      for (const f of sim.fx) {
        const ratio = Math.max(0, Math.min(1, f.ttl / (f.maxTtl || 0.5)));
        ctx.save();
        if (f.kind === 'ring') {
          const rx = g.x + (f.col + 0.5) * cs;
          const ry = g.y + (f.row + 0.5) * cs;
          const rad = (f.radius || 1) * cs * (1.08 - ratio * 0.35);
          ctx.beginPath();
          ctx.arc(rx, ry, Math.max(2, rad), 0, Math.PI * 2);
          ctx.strokeStyle = f.color || '#f1c40f';
          ctx.globalAlpha = ratio * 0.85;
          ctx.lineWidth = 2.6;
          ctx.stroke();
        } else if (f.kind === 'slash') {
          const sx = g.x + (f.col + 0.5) * cs;
          const sy = g.y + (f.row + 0.5) * cs;
          ctx.translate(sx, sy);
          ctx.rotate(f.angle || 0);
          ctx.strokeStyle = f.color || '#ff6b6b';
          ctx.globalAlpha = ratio;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.arc(0, 0, cs * 0.42, -0.95, 0.95);
          ctx.stroke();
        } else if (f.kind === 'bolt') {
          const bx = g.x + (f.col + 0.5) * cs;
          const by = g.y + (f.row + 0.5) * cs;
          ctx.strokeStyle = f.color || '#f9e79f';
          ctx.globalAlpha = ratio;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.moveTo(bx - 5, by - cs * 0.75);
          ctx.lineTo(bx + 4, by - cs * 0.3);
          ctx.lineTo(bx - 3, by - cs * 0.15);
          ctx.lineTo(bx + 2, by + 2);
          ctx.stroke();
        } else if (f.kind === 'dmg' || f.kind === 'text') {
          const tx = g.x + (f.col + 0.5) * cs;
          const ty = g.y + (f.row + 0.5) * cs - (1 - ratio) * 16;
          ctx.globalAlpha = Math.min(1, ratio * 1.35);
          ctx.font = (f.kind === 'text' ? 'bold 12.5px ' : 'bold 11px ') + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(0,0,0,0.82)';
          ctx.lineWidth = 3;
          ctx.strokeText(f.text, tx, ty);
          ctx.fillStyle = f.color || '#ffffff';
          ctx.fillText(f.text, tx, ty);
        } else if (f.kind === 'banner') {
          const bw = Math.min(g.w - 20, 250);
          const bx = g.x + (g.w - bw) * 0.5;
          const by = g.y + 10;
          ctx.globalAlpha = Math.min(1, ratio * 1.4);
          fillRoundRect(ctx, bx, by, bw, 28, 8, 'rgba(192, 57, 43, 0.90)');
          strokeRoundRect(ctx, bx, by, bw, 28, 8, '#ffd700', 1.5);
          ctx.fillStyle = '#fff9e6';
          ctx.font = 'bold 13px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(f.text, bx + bw * 0.5, by + 14);
        }
        ctx.restore();
      }
    }

    _drawBoardUnitTile(ctx, u, x, y, sz, sim, activeCard, state) {
      if (u.type === 'beast_part') {
        const beasts = SHZ.CHAR_TO_BEASTS[u.char] || [];
        const hasGold = beasts.some((b) => b.rarity === 'gold');
        // Jade/Gold rimmed waiting Beast character tile
        fillRoundRect(ctx, x, y + 2, sz, sz - 1, 8, hasGold ? '#6e4b0e' : '#43205b');
        const faceGrad = ctx.createLinearGradient(x, y, x, y + sz - 3);
        faceGrad.addColorStop(0, '#fdf6e4');
        faceGrad.addColorStop(1, hasGold ? '#f5dca4' : '#e8d4f6');
        fillRoundRect(ctx, x, y, sz, sz - 3, 8, faceGrad);
        strokeRoundRect(ctx, x, y, sz, sz - 3, 8, hasGold ? '#f39c12' : '#9b59b6', 1.8);

        ctx.fillStyle = hasGold ? '#9c4100' : '#5b2c6f';
        ctx.font = 'bold ' + Math.floor(sz * 0.54) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(u.char, x + sz * 0.5, y + sz * 0.46);

        ctx.fillStyle = hasGold ? '#b76e00' : '#7d3c98';
        ctx.font = '600 ' + Math.max(8, Math.floor(sz * 0.20)) + 'px ' + FONT_UI;
        ctx.fillText('待拼异兽', x + sz * 0.5, y + sz * 0.82);
        return;
      }

      const def = SHZ.BASE_UNITS[u.unitId];
      // Mahjong 3D bamboo/jade backing + warm ivory face
      fillRoundRect(ctx, x, y + 2.5, sz, sz - 1.5, 8, '#1b4f3a');
      const faceGrad = ctx.createLinearGradient(x, y, x, y + sz - 3);
      faceGrad.addColorStop(0, '#fbf7ee');
      faceGrad.addColorStop(1, '#e8dcc6');
      fillRoundRect(ctx, x, y, sz, sz - 3, 8, faceGrad);

      const canMerge = activeCard && (
        (activeCard.kind === 'base' && activeCard.unitId === u.unitId && (activeCard.star || 1) === u.star && u.star < SHZ.MAX_STAR) ||
        (activeCard.type === 'base' && activeCard.unitId === u.unitId && activeCard.star === u.star && activeCard.uid !== u.uid && u.star < SHZ.MAX_STAR)
      );
      const isRangedTarget = state.targetingMode === 'self_ranged' && def.isRanged;

      strokeRoundRect(
        ctx,
        x,
        y,
        sz,
        sz - 3,
        8,
        canMerge ? '#2ecc71' : (isRangedTarget ? '#f39c12' : 'rgba(90, 72, 48, 0.45)'),
        canMerge || isRangedTarget ? 2.4 : 1.2
      );

      // Star pips at top
      const stars = Math.min(SHZ.MAX_STAR, u.star || 1);
      ctx.fillStyle = stars >= 4 ? '#d35400' : '#b7850b';
      ctx.font = 'bold ' + Math.max(8, Math.floor(sz * 0.21)) + 'px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('★'.repeat(stars), x + sz * 0.5, y + 2);

      // Character with subtle recoil/stroke animation when attacking!
      ctx.save();
      const cx = x + sz * 0.5;
      const cy = y + sz * 0.55;
      ctx.translate(cx, cy);
      if (u.animTimer > 0) {
        const kick = Math.sin((u.animTimer / 0.26) * Math.PI) * 2.8;
        const ang = u.aimAngle || 0;
        ctx.translate(Math.cos(ang) * kick, Math.sin(ang) * kick);
      }
      ctx.fillStyle = def.color;
      ctx.font = 'bold ' + Math.floor(sz * 0.52) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(u.char, 0, 0);
      ctx.restore();

      // Buff / Freeze overlays
      if (u.buffSpdTimer > 0 || u.frenzyTimer > 0) {
        strokeRoundRect(ctx, x - 1, y - 1, sz + 2, sz - 1, 9, '#ff7675', 1.6);
      }
      if (u.buffRangeTimer > 0) {
        strokeRoundRect(ctx, x - 1, y - 1, sz + 2, sz - 1, 9, '#f39c12', 1.8);
      }
      if (u.freezeTimer > 0) {
        fillRoundRect(ctx, x, y, sz, sz - 3, 8, 'rgba(129, 236, 236, 0.55)');
        ctx.fillStyle = '#0984e3';
        ctx.font = 'bold 10px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText('冰' + u.freezeTimer.toFixed(1) + 's', x + sz * 0.5, y + sz * 0.5);
      }
    }

    _drawBeastPlaque(ctx, bUnit, x, y, w, h, sim, activeCard, state) {
      const def = SHZ.BEAST_MAP[bUnit.beastId];
      if (!def) return;
      const isGold = def.rarity === 'gold';

      // Base plaque shadow
      fillRoundRect(ctx, x, y + 3, w, h - 1, 10, isGold ? '#3d2502' : '#261136');

      // Rich gradient plaque body
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      if (isGold) {
        grad.addColorStop(0, '#5e3406');
        grad.addColorStop(0.5, '#874c0c');
        grad.addColorStop(1, '#4c2805');
      } else {
        grad.addColorStop(0, '#3a1c54');
        grad.addColorStop(0.5, '#5b2c7d');
        grad.addColorStop(1, '#2f1545');
      }
      fillRoundRect(ctx, x, y, w, h - 2, 10, grad);

      const canInfuse = activeCard && (activeCard.kind === 'beast_part' || activeCard.type === 'beast_part') &&
        def.chars.includes(activeCard.char);
      const isRangedTarget = state.targetingMode === 'self_ranged' && def.isRanged;

      strokeRoundRect(
        ctx,
        x,
        y,
        w,
        h - 2,
        10,
        canInfuse ? '#2ecc71' : (isRangedTarget ? '#00cec9' : (isGold ? '#f1c40f' : '#d2b4de')),
        canInfuse || isRangedTarget ? 2.6 : 1.8
      );

      // Inner ornamental frame
      strokeRoundRect(ctx, x + 3, y + 3, w - 6, h - 8, 7, 'rgba(255,255,255,0.16)', 1);

      // Top Left Level badge + Top Right Skill pips
      ctx.fillStyle = isGold ? '#ffeaa7' : '#ebdef0';
      ctx.font = 'bold ' + Math.max(9, Math.floor(h * 0.22)) + 'px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const weaponTag = bUnit.divineWeapon ? '·神铸' : '';
      ctx.fillText('Lv.' + bUnit.level + weaponTag, x + 6, y + 4);

      const skillEvery = Math.max(2, def.skillEvery - (bUnit.divineWeapon ? 1 : 0));
      const pips = '●'.repeat(Math.min(skillEvery, bUnit.atkCount)) + '○'.repeat(Math.max(0, skillEvery - bUnit.atkCount));
      ctx.textAlign = 'right';
      ctx.fillStyle = def.accent;
      ctx.font = '9px ' + FONT_UI;
      ctx.fillText(pips, x + w - 6, y + 4);

      // Dual Large Characters side by side!
      ctx.save();
      const midY = y + h * 0.54;
      if (bUnit.animTimer > 0) {
        const pulse = 1 + Math.sin((bUnit.animTimer / 0.30) * Math.PI) * 0.08;
        ctx.translate(x + w * 0.5, midY);
        ctx.scale(pulse, pulse);
        ctx.translate(-(x + w * 0.5), -midY);
      }
      ctx.fillStyle = isGold ? '#fff6d6' : '#fbf4ff';
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 3;
      ctx.font = 'bold ' + Math.floor(h * 0.50) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(def.chars[0], x + w * 0.31, midY);
      ctx.fillText(def.chars[1], x + w * 0.69, midY);
      ctx.restore();

      // XP bar along bottom
      const xpRatio = Math.max(0, Math.min(1, bUnit.xp / Math.max(1, bUnit.xpNeed)));
      const barX = x + 8;
      const barY = y + h - 7;
      const barW = w - 16;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(barX, barY, barW, 3);
      ctx.fillStyle = isGold ? '#f1c40f' : '#bb8fce';
      ctx.fillRect(barX, barY, barW * xpRatio, 3);

      // 双兽争锋 badge
      if (sim.modifier.id === 'shuangshou_zhengfeng' && sim.opponentBeastIds.has(bUnit.beastId)) {
        fillRoundRect(ctx, x + w * 0.5 - 16, y + 3, 32, 12, 4, '#c0392b');
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 8.5px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('争锋!', x + w * 0.5, y + 9);
      }

      if (canInfuse) {
        fillRoundRect(ctx, x + w * 0.5 - 26, y + h * 0.5 - 8, 52, 16, 5, 'rgba(39, 174, 96, 0.92)');
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('灌注Lv+2', x + w * 0.5, y + h * 0.5);
      }

      if (bUnit.freezeTimer > 0) {
        fillRoundRect(ctx, x, y, w, h - 2, 10, 'rgba(129, 236, 236, 0.52)');
        ctx.fillStyle = '#0652dd';
        ctx.font = 'bold 11px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('❄ 昆仑冰封 ' + bUnit.freezeTimer.toFixed(1) + 's', x + w * 0.5, y + h * 0.5);
      }
    }

    _drawEnemy(ctx, g, sim, e) {
      const cs = g.cell;
      const pos = sim.getEnemyPos(e);
      const ex = g.x + (pos.x + 0.5) * cs;
      const ey = g.y + (pos.y + 0.5) * cs;
      const rad = e.isBoss ? cs * 0.46 : (e.isElite ? cs * 0.38 : cs * 0.33);

      ctx.save();
      if (e.shieldTimer > 0) {
        ctx.beginPath();
        ctx.arc(ex, ey, rad + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#5dade2';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(ex, ey, rad, 0, Math.PI * 2);
      ctx.fillStyle = e.stunTimer > 0 ? '#2980b9' : (e.color || '#1b1f24');
      ctx.fill();
      ctx.strokeStyle = e.isBoss ? '#ffd700' : (e.burnTimer > 0 ? '#ff793f' : (e.vulnTimer > 0 ? '#feca57' : '#e74c3c'));
      ctx.lineWidth = e.isBoss ? 2.4 : 1.5;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.floor(rad * 1.25) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(e.char, ex, ey + 1);

      // Overhead HP bar
      const bw = rad * 2.05;
      const bh = e.isBoss ? 5 : 3.5;
      const bx = ex - bw * 0.5;
      const by = ey - rad - bh - 3;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect(bx, by, bw, bh);
      const hr = Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp)));
      ctx.fillStyle = e.isBoss ? '#f1c40f' : '#ff5252';
      ctx.fillRect(bx, by, bw * hr, bh);
      ctx.restore();
    }

    _drawBenchAndDock(ctx, state) {
      const bb = this.layout.benchBar;
      const ab = this.layout.actionBar;
      const sim = state.selfSim;

      // Bench row: 5 Mahjong card slots + 1 Recycle Cauldron on right
      const gap = 6;
      const recycleW = Math.max(54, Math.floor(bb.w * 0.17));
      const slotsAreaW = bb.w - recycleW - gap;
      const slotW = Math.floor((slotsAreaW - gap * 4) / 5);
      const slotH = bb.h;

      this.hitZones.bench = [];
      for (let i = 0; i < 5; i++) {
        const sx = bb.x + i * (slotW + gap);
        const sy = bb.y;
        const rect = { x: sx, y: sy, w: slotW, h: slotH };
        this.hitZones.bench.push(rect);

        fillRoundRect(ctx, sx, sy, slotW, slotH, 9, 'rgba(255,255,255,0.045)');
        strokeRoundRect(ctx, sx, sy, slotW, slotH, 9, 'rgba(255,255,255,0.12)', 1);

        const card = sim.bench[i];
        if (!card) {
          ctx.fillStyle = 'rgba(255,255,255,0.14)';
          ctx.font = '10px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('空席', sx + slotW * 0.5, sy + slotH * 0.5);
          continue;
        }

        const isSelected = state.selected && state.selected.source === 'bench' && state.selected.index === i;
        const isDragged = state.drag && state.drag.source === 'bench' && state.drag.moved && state.drag.index === i;
        ctx.save();
        if (isDragged) ctx.globalAlpha = 0.32;
        const liftY = isSelected ? -5 : 0;
        this._drawBenchMahjongCard(ctx, card, sx + 2, sy + 2 + liftY, slotW - 4, slotH - 4, isSelected, state.setup.roster, sim);
        ctx.restore();
      }

      // Recycle Cauldron (炼化炉)
      const rx = bb.x + bb.w - recycleW;
      const ry = bb.y;
      const rRect = { x: rx, y: ry, w: recycleW, h: slotH };
      this.hitZones.recycle = rRect;
      const holdingSomething = Boolean((state.drag && state.drag.moved) || state.selected);
      fillRoundRect(ctx, rx, ry, recycleW, slotH, 9, holdingSomething ? 'rgba(230, 126, 34, 0.28)' : 'rgba(255,255,255,0.06)');
      strokeRoundRect(ctx, rx, ry, recycleW, slotH, 9, holdingSomething ? '#f39c12' : 'rgba(255,255,255,0.16)', holdingSomething ? 2 : 1);
      ctx.fillStyle = holdingSomething ? '#ffeaa7' : '#bdc3c7';
      ctx.font = 'bold 12px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔥炼化', rx + recycleW * 0.5, ry + slotH * 0.38);
      ctx.fillStyle = '#95a5a6';
      ctx.font = '10px ' + FONT_UI;
      ctx.fillText('拖入换灵', rx + recycleW * 0.5, ry + slotH * 0.72);

      // Action Row: Active Talisman + Passive Badge + Summon Button
      const actW = Math.floor(ab.w * 0.35);
      const pasW = Math.floor(ab.w * 0.21);
      const sumW = ab.w - actW - pasW - gap * 2;

      const actRect = { x: ab.x, y: ab.y, w: actW, h: ab.h };
      const pasRect = { x: ab.x + actW + gap, y: ab.y, w: pasW, h: ab.h };
      const sumRect = { x: pasRect.x + pasW + gap, y: ab.y, w: sumW, h: ab.h };
      this.hitZones.activeTalisman = actRect;
      this.hitZones.passiveTalisman = pasRect;
      this.hitZones.summon = sumRect;

      // Active Talisman Button
      const tal = sim.activeTalisman;
      const ready = sim.talismanCd <= 0;
      const targetingActive = Boolean(state.targetingMode);
      fillRoundRect(
        ctx,
        actRect.x,
        actRect.y,
        actRect.w,
        actRect.h,
        10,
        targetingActive ? 'rgba(0, 206, 201, 0.30)' : (ready ? 'rgba(142, 68, 173, 0.36)' : 'rgba(255,255,255,0.06)')
      );
      if (!ready && sim.talismanMaxCd > 0) {
        const prog = 1 - sim.talismanCd / sim.talismanMaxCd;
        fillRoundRect(ctx, actRect.x, actRect.y, actRect.w * prog, actRect.h, 10, 'rgba(155, 89, 182, 0.18)');
      }
      strokeRoundRect(
        ctx,
        actRect.x,
        actRect.y,
        actRect.w,
        actRect.h,
        10,
        targetingActive ? '#00cec9' : (ready ? '#d2b4de' : 'rgba(255,255,255,0.15)'),
        ready ? 1.8 : 1
      );
      ctx.fillStyle = ready ? '#fff' : '#b2bec3';
      ctx.font = 'bold 12.5px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.fillText('⚡ ' + (tal ? tal.name : '主动灵宝'), actRect.x + actRect.w * 0.5, actRect.y + actRect.h * 0.37, actRect.w - 10);
      ctx.fillStyle = targetingActive ? '#81ecec' : (ready ? '#f9e79f' : '#95a5a6');
      ctx.font = '10.5px ' + FONT_UI;
      ctx.fillText(
        targetingActive ? '再点自动释放' : (ready ? '点击释放神通' : ('冷却 ' + sim.talismanCd.toFixed(1) + 's')),
        actRect.x + actRect.w * 0.5,
        actRect.y + actRect.h * 0.72
      );

      // Passive Talisman Badge
      const pas = sim.passiveTalisman;
      fillRoundRect(ctx, pasRect.x, pasRect.y, pasRect.w, pasRect.h, 10, 'rgba(39, 174, 96, 0.14)');
      strokeRoundRect(ctx, pasRect.x, pasRect.y, pasRect.w, pasRect.h, 10, 'rgba(130, 224, 170, 0.35)', 1);
      ctx.fillStyle = '#abebc6';
      ctx.font = 'bold 11px ' + FONT_UI;
      ctx.fillText(pas ? pas.name : '被动', pasRect.x + pasRect.w * 0.5, pasRect.y + pasRect.h * 0.38, pasRect.w - 8);
      ctx.fillStyle = '#82e0aa';
      ctx.font = '9.5px ' + FONT_UI;
      ctx.fillText('被动生效ⓘ', pasRect.x + pasRect.w * 0.5, pasRect.y + pasRect.h * 0.72);

      // Primary Summon Button (聚灵抽牌)
      const emptySlots = sim.bench.filter((x) => !x).length;
      const fullCost = sim.getSummonCost();
      const actualCost = emptySlots > 0 ? Math.max(5, Math.ceil((fullCost * emptySlots) / 5)) : fullCost;
      const canSummon = emptySlots > 0 && sim.spirit >= actualCost;

      const sumGrad = ctx.createLinearGradient(sumRect.x, sumRect.y, sumRect.x, sumRect.y + sumRect.h);
      if (canSummon) {
        sumGrad.addColorStop(0, '#f39c12');
        sumGrad.addColorStop(1, '#d35400');
      } else {
        sumGrad.addColorStop(0, '#34495e');
        sumGrad.addColorStop(1, '#2c3e50');
      }
      fillRoundRect(ctx, sumRect.x, sumRect.y, sumRect.w, sumRect.h, 10, sumGrad);
      strokeRoundRect(ctx, sumRect.x, sumRect.y, sumRect.w, sumRect.h, 10, canSummon ? '#ffeaa7' : 'rgba(255,255,255,0.16)', canSummon ? 1.8 : 1);

      ctx.fillStyle = canSummon ? '#ffffff' : '#95a5a6';
      ctx.font = 'bold 13.5px ' + FONT_UI;
      ctx.fillText('✨ 聚灵抽牌', sumRect.x + sumRect.w * 0.5, sumRect.y + sumRect.h * 0.37);
      ctx.fillStyle = canSummon ? '#fff6d6' : '#7f8c8d';
      ctx.font = '600 10.5px ' + FONT_UI;
      const subText = emptySlots === 0 ? '备战席已满' : ('消耗 ' + actualCost + ' 灵 · 补 ' + emptySlots + ' 牌');
      ctx.fillText(subText, sumRect.x + sumRect.w * 0.5, sumRect.y + sumRect.h * 0.73, sumRect.w - 8);
    }

    _drawBenchMahjongCard(ctx, card, x, y, w, h, isSelected, roster, sim) {
      if (card.kind === 'beast_part') {
        const matchBeasts = (roster || SHZ.BEASTS).filter((b) => b.chars.includes(card.char));
        const bRef = matchBeasts[0] || (SHZ.CHAR_TO_BEASTS[card.char] && SHZ.CHAR_TO_BEASTS[card.char][0]);
        const isGold = bRef && bRef.rarity === 'gold';

        fillRoundRect(ctx, x, y + 2, w, h - 1, 7, isGold ? '#5c3c06' : '#3a1a52');
        const g = ctx.createLinearGradient(x, y, x, y + h - 3);
        g.addColorStop(0, '#fff9eb');
        g.addColorStop(1, isGold ? '#f6dc9f' : '#ead4f7');
        fillRoundRect(ctx, x, y, w, h - 3, 7, g);
        strokeRoundRect(ctx, x, y, w, h - 3, 7, isSelected ? '#00cec9' : (isGold ? '#f39c12' : '#9b59b6'), isSelected ? 2.4 : 1.6);

        ctx.fillStyle = isGold ? '#9c4100' : '#5b2c6f';
        ctx.font = 'bold ' + Math.floor(Math.min(w, h) * 0.50) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(card.char, x + w * 0.5, y + h * 0.42);

        const tag = matchBeasts.length > 1 ? '多兽字' : (bRef ? bRef.name : '异兽');
        ctx.fillStyle = isGold ? '#b76e00' : '#7d3c98';
        ctx.font = 'bold 9.5px ' + FONT_UI;
        ctx.fillText(tag, x + w * 0.5, y + h * 0.79, w - 4);
        return;
      }

      if (card.kind === 'tool') {
        fillRoundRect(ctx, x, y + 2, w, h - 1, 7, '#2c3e50');
        fillRoundRect(ctx, x, y, w, h - 3, 7, '#dfe6e9');
        strokeRoundRect(ctx, x, y, w, h - 3, 7, isSelected ? '#00cec9' : '#7f8c8d', isSelected ? 2.4 : 1.4);
        ctx.fillStyle = '#2d3436';
        ctx.font = 'bold ' + Math.floor(Math.min(w, h) * 0.50) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('凿', x + w * 0.5, y + h * 0.42);
        ctx.fillStyle = '#636e72';
        ctx.font = 'bold 9.5px ' + FONT_UI;
        ctx.fillText('开岩格', x + w * 0.5, y + h * 0.79);
        return;
      }

      const def = SHZ.BASE_UNITS[card.unitId];
      fillRoundRect(ctx, x, y + 2, w, h - 1, 7, '#1b4f3a');
      const g = ctx.createLinearGradient(x, y, x, y + h - 3);
      g.addColorStop(0, '#fcf9f2');
      g.addColorStop(1, '#e8dcc7');
      fillRoundRect(ctx, x, y, w, h - 3, 7, g);
      strokeRoundRect(ctx, x, y, w, h - 3, 7, isSelected ? '#00cec9' : 'rgba(90,72,48,0.45)', isSelected ? 2.4 : 1.2);

      ctx.fillStyle = def.color;
      ctx.font = 'bold ' + Math.floor(Math.min(w, h) * 0.50) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(def.char, x + w * 0.5, y + h * 0.42);

      ctx.fillStyle = '#5d4e3c';
      ctx.font = '600 9.5px ' + FONT_UI;
      ctx.fillText(def.role.slice(0, 4), x + w * 0.5, y + h * 0.79, w - 4);
    }

    _drawSelectionAndDragOverlay(ctx, state) {
      const g = this.layout.selfGrid;
      const cs = g.cell;
      const sim = state.selfSim;

      // Range circle + tooltip when selecting a board unit
      if (state.selected && state.selected.source === 'board') {
        const cell = sim.cells[state.selected.row] && sim.cells[state.selected.row][state.selected.col];
        const master = sim._resolveMasterUnit(cell);
        if (master) {
          const cx = g.x + (master.type === 'beast' ? master.col + 1.0 : master.col + 0.5) * cs;
          const cy = g.y + (master.row + 0.5) * cs;
          const range = sim.getUnitEffectiveRange(master);
          if (range > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(cx, cy, range * cs, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(0, 206, 201, 0.10)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0, 206, 201, 0.75)';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.restore();
          }

          // Highlight selected cell border
          const sx = g.x + master.col * cs + 1;
          const sy = g.y + master.row * cs + 1;
          const sw = (master.type === 'beast' ? cs * 2 : cs) - 2;
          strokeRoundRect(ctx, sx, sy, sw, cs - 2, 9, '#00cec9', 2.4);

          // Compact unit info banner at top of selfGrid
          let infoTxt = '';
          if (master.type === 'beast') {
            const bDef = SHZ.BEAST_MAP[master.beastId];
            infoTxt = '【' + bDef.name + ' Lv.' + master.level + '】' + bDef.skillName + ' · 点空位可换阵或拖至炼化';
          } else if (master.type === 'base') {
            const def = SHZ.BASE_UNITS[master.unitId];
            infoTxt = '【' + def.name + ' ★' + master.star + '】' + def.desc;
          } else {
            infoTxt = '【' + master.char + '】左右相邻拼合对应另一单字即可化为山海异兽！';
          }
          fillRoundRect(ctx, g.x + 6, g.y + 4, g.w - 12, 22, 6, 'rgba(15, 22, 32, 0.88)');
          strokeRoundRect(ctx, g.x + 6, g.y + 4, g.w - 12, 22, 6, 'rgba(0, 206, 201, 0.55)', 1);
          ctx.fillStyle = '#e8f8f5';
          ctx.font = '11px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(infoTxt, g.x + g.w * 0.5, g.y + 15, g.w - 20);
        }
      }

      // Floating drag ghost + hover range preview!
      if (state.drag && state.drag.moved) {
        const d = state.drag;
        const gx = d.x;
        const gy = d.y - 22; // Thumb offset so finger never hides target cell!
        const hoverCell = this.pointToSelfCell(d.x, d.y);

        let previewRange = 0;
        let labelChar = '?';
        let isBeastWide = false;

        if (d.source === 'bench') {
          const card = sim.bench[d.index];
          if (card) {
            labelChar = card.char;
            if (card.kind === 'base' && SHZ.BASE_UNITS[card.unitId]) {
              previewRange = SHZ.BASE_UNITS[card.unitId].range || 0;
            }
          }
        } else if (d.source === 'board') {
          const cell = sim.cells[d.row] && sim.cells[d.row][d.col];
          const master = sim._resolveMasterUnit(cell);
          if (master) {
            previewRange = sim.getUnitEffectiveRange(master);
            if (master.type === 'beast') {
              isBeastWide = true;
              labelChar = SHZ.BEAST_MAP[master.beastId].name;
            } else {
              labelChar = master.char;
            }
          }
        }

        if (hoverCell) {
          const hx = g.x + hoverCell.col * cs;
          const hy = g.y + hoverCell.row * cs;
          const hw = isBeastWide ? cs * 2 : cs;
          strokeRoundRect(ctx, hx + 1, hy + 1, hw - 2, cs - 2, 8, '#ffeaa7', 2.4);

          if (previewRange > 0) {
            const rcx = hx + hw * 0.5;
            const rcy = hy + cs * 0.5;
            ctx.save();
            ctx.beginPath();
            ctx.arc(rcx, rcy, previewRange * cs, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(241, 196, 15, 0.11)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(241, 196, 15, 0.72)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Draw floating ghost tile
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 12;
        const gw = isBeastWide ? cs * 1.9 : cs * 0.96;
        const gh = cs * 0.96;
        fillRoundRect(ctx, gx - gw * 0.5, gy - gh * 0.5, gw, gh, 9, isBeastWide ? '#6e4b0e' : '#faf4e6');
        strokeRoundRect(ctx, gx - gw * 0.5, gy - gh * 0.5, gw, gh, 9, '#f1c40f', 2.2);
        ctx.fillStyle = isBeastWide ? '#fff5d6' : '#c0392b';
        ctx.font = 'bold ' + Math.floor(cs * 0.48) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelChar, gx, gy);
        ctx.restore();
      }
    }

    _drawFloatingToastAndEmotes(ctx, state) {
      const { W } = this.layout;
      if (state.oppEmote && state.oppEmote.ttl > 0) {
        const og = this.layout.oppGrid;
        fillRoundRect(ctx, og.x + 12, og.y + 8, 132, 28, 14, 'rgba(255, 255, 255, 0.94)');
        ctx.fillStyle = '#2d3436';
        ctx.font = 'bold 12px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(state.oppEmote.text, og.x + 78, og.y + 22);
      }
      if (state.selfEmote && state.selfEmote.ttl > 0) {
        const sg = this.layout.selfGrid;
        fillRoundRect(ctx, sg.x + sg.w - 144, sg.y + 8, 132, 28, 14, 'rgba(255, 255, 255, 0.94)');
        ctx.fillStyle = '#2d3436';
        ctx.font = 'bold 12px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(state.selfEmote.text, sg.x + sg.w - 78, sg.y + 22);
      }
      if (state.toast && state.toast.ttl > 0) {
        const tw = Math.min(W - 32, Math.max(180, state.toast.text.length * 14 + 28));
        const tx = (W - tw) * 0.5;
        const ty = this.layout.centerBar.y - 34;
        fillRoundRect(ctx, tx, ty, tw, 28, 14, 'rgba(15, 20, 28, 0.92)');
        strokeRoundRect(ctx, tx, ty, tw, 28, 14, 'rgba(241, 196, 15, 0.65)', 1.2);
        ctx.fillStyle = '#ffeaa7';
        ctx.font = '600 12px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(state.toast.text, W * 0.5, ty + 14, tw - 16);
      }
    }

    _drawMiniTile(ctx, x, y, w, h, ch, color, stars, isBeastPart, isFrozen) {
      fillRoundRect(ctx, x, y, w, h, 3, isBeastPart ? '#ede0f7' : '#f5eedc');
      ctx.fillStyle = color;
      ctx.font = 'bold ' + Math.max(8, Math.floor(h * 0.58)) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ch, x + w * 0.5, y + h * 0.54);
      if (stars > 1) {
        ctx.fillStyle = '#d35400';
        ctx.font = 'bold 7px ' + FONT_UI;
        ctx.fillText(String(stars), x + w - 4, y + 4);
      }
      if (isFrozen) {
        fillRoundRect(ctx, x, y, w, h, 3, 'rgba(129, 236, 236, 0.50)');
      }
    }

    _interpPathPos(path, prog) {
      const idx = Math.max(0, Math.min(path.length - 1, Math.floor(prog)));
      const next = Math.min(path.length - 1, idx + 1);
      const f = prog - idx;
      return {
        x: path[idx][0] + (path[next][0] - path[idx][0]) * f,
        y: path[idx][1] + (path[next][1] - path[idx][1]) * f
      };
    }
  }

  SHZ.BattleRenderer = BattleRenderer;
})(window);

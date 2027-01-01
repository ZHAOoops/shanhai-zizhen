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
        pauseBtn: null,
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
      if (inside(hz.pauseBtn)) return { kind: 'pause' };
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

    // 宽松磁吸判定：手指拖到目标格旁边、路边或抽卡区附近也能顺畅吸附合成/落位/放回抽卡区！
    findSmartDropTarget(px, py, sim, heldCard, dragSource) {
      if (!this.layout || !sim) return this.hitTest(px, py);
      const hz = this.hitZones;
      const padHit = (r, pad) => r && px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad;

      // 1. 卖掉区域（留出宽松边缘）
      if (padHit(hz.recycle, 12)) {
        return { kind: 'recycle' };
      }

      // 2. 抽卡区（5个卡槽）：支持从场地把任意单位拖回抽卡区，或在抽卡区内交换/合并
      const bb = this.layout.benchBar;
      if (bb && px >= bb.x - 16 && px <= bb.x + bb.w + 16 && py >= bb.y - 16 && py <= bb.y + bb.h + 18) {
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < hz.bench.length; i++) {
          const r = hz.bench[i];
          const cx = r.x + r.w * 0.5;
          const cy = r.y + r.h * 0.5;
          const d = Math.hypot(px - cx, py - cy);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) return { kind: 'bench', index: bestIdx };
      }

      // 3. 己方棋盘宽松磁吸（以略微偏上的视觉牌面中心为基准，消除手指遮挡偏差）
      const g = this.layout.selfGrid;
      const cs = g.cell;
      const focusY = py - 10;
      if (px < g.x - cs * 0.85 || px > g.x + g.w + cs * 0.85 || focusY < g.y - cs * 0.85 || focusY > g.y + g.h + cs * 0.65) {
        return this.hitTest(px, py);
      }

      const fCol = (px - g.x) / cs - 0.5;
      const fRow = (focusY - g.y) / cs - 0.5;
      const exactCol = Math.min(SHZ.GRID_COLS - 1, Math.max(0, Math.floor((px - g.x) / cs)));
      const exactRow = Math.min(SHZ.GRID_ROWS - 1, Math.max(0, Math.floor((focusY - g.y) / cs)));

      const isChisel = heldCard && (heldCard.kind === 'tool' || heldCard.type === 'tool');
      const isBeastPart = heldCard && (heldCard.kind === 'beast_part' || heldCard.type === 'beast_part');
      const isBase = heldCard && (heldCard.kind === 'base' || heldCard.type === 'base');
      const isWholeBeast = heldCard && (heldCard.kind === 'beast_whole' || heldCard.type === 'beast');

      // 3a. 拿着「凿」：自动吸附附近 1.65 格内最近的灰色石头格！
      if (isChisel) {
        const exactCell = sim.cells[exactRow][exactCol];
        if (!exactCell.isRoad && !exactCell.unlocked) {
          return { kind: 'self_cell', col: exactCol, row: exactRow };
        }
        let best = null;
        let bestD = 1.65;
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const cell = sim.cells[r][c];
            if (!cell.isRoad && !cell.unlocked) {
              const d = Math.hypot(c - fCol, r - fRow);
              if (d < bestD) {
                bestD = d;
                best = { kind: 'self_cell', col: c, row: r };
              }
            }
          }
        }
        if (best) return best;
      }

      // 3b. 拿着整只 1x2 神兽：自动寻找附近合法的横向双格！
      if (isWholeBeast) {
        let best = null;
        let bestD = 1.65;
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS - 1; c++) {
            const cL = sim.cells[r][c];
            const cR = sim.cells[r][c + 1];
            if (!cL.isRoad && !cR.isRoad && cL.unlocked && cR.unlocked && cL.craterTimer <= 0 && cR.craterTimer <= 0) {
              const d = Math.hypot((c + 0.5) - fCol, r - fRow);
              if (d < bestD) {
                bestD = d;
                best = { kind: 'self_cell', col: c, row: r };
              }
            }
          }
        }
        if (best) return best;
      }

      // 3c. 拿着神兽单字：优先磁吸周围 1.45 格内能严格按「左+右」顺序拼成神兽的相邻格！
      if (isBeastPart) {
        const ch = heldCard.char;
        let bestFuse = null;
        let bestFuseD = 1.45;
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const cell = sim.cells[r][c];
            if (cell.isRoad || !cell.unlocked || cell.craterTimer > 0) continue;
            // 不与自身原位置误判
            if (dragSource && dragSource.source === 'board' && dragSource.col === c && dragSource.row === r) continue;
            // 左邻是左字，当前格放右字 ch
            const leftMatch = c > 0 && sim.cells[r][c - 1].unit && sim.cells[r][c - 1].unit.type === 'beast_part' &&
              !(dragSource && dragSource.source === 'board' && dragSource.col === c - 1 && dragSource.row === r) &&
              sim._findMatchingBeastOrdered(sim.cells[r][c - 1].unit.char, ch);
            // 右邻是右字，当前格放左字 ch
            const rightMatch = c + 1 < SHZ.GRID_COLS && sim.cells[r][c + 1].unit && sim.cells[r][c + 1].unit.type === 'beast_part' &&
              !(dragSource && dragSource.source === 'board' && dragSource.col === c + 1 && dragSource.row === r) &&
              sim._findMatchingBeastOrdered(ch, sim.cells[r][c + 1].unit.char);
            if ((leftMatch || rightMatch) && (!cell.unit || dragSource.source === 'bench')) {
              const d = Math.hypot(c - fCol, r - fRow);
              if (d < bestFuseD) {
                bestFuseD = d;
                bestFuse = { kind: 'self_cell', col: c, row: r };
              }
            }
          }
        }
        if (bestFuse) return bestFuse;

        // 其次检查附近 1.25 格内是否有已觉醒的同名神兽可吞字升级
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const u = sim.cells[r][c].unit;
            if (u && u.type === 'beast') {
              const def = SHZ.BEAST_MAP[u.beastId];
              if (def && def.chars.includes(ch)) {
                const d = Math.hypot((c + 0.5) - fCol, r - fRow);
                if (d < 1.15) return { kind: 'self_cell', col: c, row: r };
              }
            }
          }
        }
      }

      // 3d. 拿着基础单字兵：附近 1.25 格有同种同星兵时优先磁吸合成（尤其松手偏到路边时！）
      if (isBase) {
        const exactCell = sim.cells[exactRow][exactCol];
        const exactMaster = sim._resolveMasterUnit(exactCell);
        const uStar = heldCard.star || 1;
        // 如果正好落在空格上，尊重玩家铺场意图；但如果落在路上/石头上，或擦边碰到同星兵则自动磁吸合成！
        const exactIsEmptyOpen = !exactCell.isRoad && exactCell.unlocked && exactCell.craterTimer <= 0 && !exactMaster;
        if (!exactIsEmptyOpen) {
          let bestMerge = null;
          let bestMergeD = 1.38;
          for (let r = 0; r < SHZ.GRID_ROWS; r++) {
            for (let c = 0; c < SHZ.GRID_COLS; c++) {
              if (dragSource && dragSource.source === 'board' && dragSource.col === c && dragSource.row === r) continue;
              const u = sim.cells[r][c].unit;
              if (u && u.type === 'base' && u.unitId === heldCard.unitId && u.star === uStar && u.star < SHZ.MAX_STAR) {
                const d = Math.hypot(c - fCol, r - fRow);
                if (d < bestMergeD) {
                  bestMergeD = d;
                  bestMerge = { kind: 'self_cell', col: c, row: r };
                }
              }
            }
          }
          if (bestMerge) return bestMerge;
        }
      }

      // 3e. 通用容错：如果手指松开时偏到了路上或未解锁石头上，自动吸附最近 1.35 格内的可用解锁格！
      const exactCell = sim.cells[exactRow][exactCol];
      if (!exactCell.isRoad && exactCell.unlocked && exactCell.craterTimer <= 0) {
        return { kind: 'self_cell', col: exactCol, row: exactRow };
      }

      let bestOpen = null;
      let bestOpenD = 1.38;
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = sim.cells[r][c];
          if (!cell.isRoad && cell.unlocked && cell.craterTimer <= 0) {
            // 空位稍微优先于已有单位格
            const penalty = cell.unit ? 0.28 : 0;
            const d = Math.hypot(c - fCol, r - fRow) + penalty;
            if (d < bestOpenD) {
              bestOpenD = d;
              bestOpen = { kind: 'self_cell', col: c, row: r };
            }
          }
        }
      }
      if (bestOpen) return bestOpen;

      return { kind: 'self_cell', col: exactCol, row: exactRow };
    }

    // 生成任意位置（鼠标悬停 / 手机长按 / 点击地形）的通俗属性说明卡数据
    buildInspectData(px, py, state) {
      if (!this.layout || !state || !state.selfSim) return null;
      const sim = state.selfSim;
      const setup = state.setup;
      const g = this.layout.selfGrid;
      const og = this.layout.oppGrid;

      // 辅助：格式化某单字在本局对应的神兽拼法
      const describeBeastChar = (ch) => {
        const inRoster = (setup.roster || []).filter((b) => b.chars.includes(ch));
        const list = inRoster.length ? inRoster : (SHZ.CHAR_TO_BEASTS[ch] || []);
        const recipes = list.map((b) => b.chars[0] + ' + ' + b.chars[1] + ' → ' + b.name);
        return {
          pillText: recipes.length ? recipes.join('  ·  ') : (ch + '（合成神兽）'),
          badgeColor: '#7d3c98',
          lines: []
        };
      };

      // 辅助：格式化基础图标武器/钱田的实时属性与白话用途
      const describeBaseUnit = (unitId, star, onFudi, polishBonus, buffRangePerm) => {
        const def = SHZ.BASE_UNITS[unitId];
        if (!def) return null;
        const st = star || 1;
        const starMult = Math.pow(SHZ.MERGE_MULT, st - 1);
        if (unitId === 'farm') {
          const gain = SHZ.getFarmYield ? SHZ.getFarmYield(st) : Math.max(1, Math.round(def.yieldAmt * starMult));
          let interval = def.interval;
          if (sim.passiveTalisman && sim.passiveTalisman.id === 'jubao_basin') interval /= 1.35;
          return {
            title: def.name + ' ★' + st,
            badge: st >= SHZ.MAX_STAR ? '满星' : '',
            badgeColor: '#1e8449',
            stats: '每 ' + interval.toFixed(1) + '秒 +' + gain + '金币',
            lines: []
          };
        }
        let atk = def.atk * starMult;
        if (sim.passiveTalisman && sim.passiveTalisman.id === 'xingtian_drum') atk *= 1.30;
        const spdMult = 1 + (polishBonus || 0) + (onFudi ? 0.25 : 0);
        const aps = spdMult / def.interval;
        const shortMap = {
          blade: '圆心一圈群伤',
          spear: '直线穿透4怪',
          bow: '远程高频单点',
          stomp: '群伤减速25%'
        };
        return {
          title: def.name + ' ★' + st,
          badge: onFudi ? '★宝地' : (st >= SHZ.MAX_STAR ? '满星' : ''),
          badgeColor: '#c96f18',
          stats: '攻' + Math.round(atk) + ' · 速' + aps.toFixed(1) + '/s · ' + (shortMap[unitId] || def.role),
          lines: []
        };
      };

      // 辅助：格式化已合体神兽的实时属性与白话用途
      const describeBeast = (beastId, level, xp, xpNeed, onFudi, divineWeapon, taotieBonus, polishBonus, buffRangePerm) => {
        const def = SHZ.BEAST_MAP[beastId];
        if (!def) return null;
        const lv = level || 1;
        const maxLv = SHZ.MAX_BEAST_LEVEL || 10;
        const isMax = lv >= maxLv;
        const perLv = (sim.passiveTalisman && sim.passiveTalisman.id === 'shanhai_scroll') ? 0.33 : 0.28;
        let atk = def.atk * (1 + (lv - 1) * perLv) * (1 + (taotieBonus || 0));
        if (divineWeapon) atk *= 1.35;
        if (sim.modifier.id === 'longmai_tongyuan' && (def.family === 'dragon' || def.family === 'fiend')) atk *= 2.0;
        if (sim.modifier.id === 'shuangshou_zhengfeng' && sim.opponentBeastIds.has(beastId)) atk *= 1.65;
        const spdMult = 1 + (polishBonus || 0) + (onFudi ? 0.25 : 0);
        const aps = spdMult / def.interval;
        const shortBeastMap = {
          qinglong: '三连风刃 · 邻格+12%攻速',
          baihu: '暴击破甲 · 怪受伤+25%',
          zhuque: '火雨轰炸4处并灼烧',
          xuanwu: '寒潮群伤 · 冰冻1.4秒',
          qilin: '五雷群伤 · 邻格+18%伤',
          fenghuang: '烈焰穿透 · 眩晕群怪',
          taotie: '吞杀残血 · 永久涨攻',
          pixiu: '穿透攻击 · 概率爆金',
          jiaolong: '水浪穿透 · 推退减速',
          dapeng: '超远狂风 · 吹退群怪',
          jiuwei: '按生命比例削血克Boss',
          nianshou: '火球在怪间5连弹射'
        };
        const lines = [shortBeastMap[beastId] || def.skillName];
        const xpPart = typeof xp === 'number'
          ? (isMax ? ' · 满级' : (' · ' + Math.floor(xp) + '/' + xpNeed))
          : '';
        return {
          title: def.name + ' Lv.' + lv,
          badge: (onFudi ? '★' : '') + def.chars[0] + '+' + def.chars[1],
          badgeColor: def.rarity === 'gold' ? '#c9780e' : '#7d3c98',
          stats: '攻' + Math.round(atk) + ' · 速' + aps.toFixed(1) + '/s' + xpPart,
          lines
        };
      };

      // 1. 先检查我方棋盘上的移动怪物（方便悬停/长按查看怪物血量、移速与掉钱）
      if (px >= g.x && px <= g.x + g.w && py >= g.y && py <= g.y + g.h) {
        const cs = g.cell;
        for (let i = sim.enemies.length - 1; i >= 0; i--) {
          const e = sim.enemies[i];
          const pos = sim.getEnemyPos(e);
          const ex = g.x + (pos.x + 0.5) * cs;
          const ey = g.y + (pos.y + 0.5) * cs;
          if (Math.hypot(px - ex, py - ey) <= cs * 0.44) {
            const bossShort = {
              xiangliu: '毒雾减速2单位',
              xingtian: '劈裂空地禁放兵',
              jiuying: '周期水盾减伤',
              hundun: '边走边少量回血'
            };
            if (!e.isBoss) {
              return {
                pillText: '小怪 · 血 ' + Math.max(1, Math.ceil(e.hp)) + '/' + e.maxHp + ' · +' + (e.reward || 1) + '金',
                badgeColor: '#c0392b',
                anchorX: ex,
                anchorY: ey
              };
            }
            return {
              title: e.bossName,
              badge: '',
              badgeColor: '#c0392b',
              stats: '血 ' + Math.max(1, Math.ceil(e.hp)) + '/' + e.maxHp + (bossShort[e.bossId] ? (' · ' + bossShort[e.bossId]) : ''),
              lines: [],
              anchorX: ex,
              anchorY: ey
            };
          }
        }
      }

      const hit = this.hitTest(px, py);
      if (!hit) return null;

      // 2. 我方棋盘格子（包含单位、宝地、空地、岩石、出怪口、基地）
      if (hit.kind === 'self_cell') {
        const cell = sim.cells[hit.row] && sim.cells[hit.row][hit.col];
        if (!cell) return null;
        const cx = g.x + (hit.col + 0.5) * g.cell;
        const cy = g.y + (hit.row + 0.5) * g.cell;

        if (cell.isRoad) {
          const path = setup.map.path;
          const pEnd = path[path.length - 1];
          if (hit.col === pEnd[0] && hit.row === pEnd[1]) {
            return {
              pillText: '基地 ' + sim.hp + '/' + sim.maxHp + '❤ · ' + (sim.shields > 0 ? ('护盾×' + sim.shields + '免伤') : '漏怪-1❤ Boss-2❤'),
              badgeColor: '#1e8449',
              anchorX: cx,
              anchorY: cy
            };
          }
          return null;
        }

        if (!cell.unlocked) {
          return null;
        }

        const master = sim._resolveMasterUnit(cell);
        if (master) {
          const onFudi = this.isMasterOnFudi(sim, master);
          const range = sim.getUnitEffectiveRange(master);
          const ucx = g.x + (master.type === 'beast' ? master.col + 1.0 : master.col + 0.5) * g.cell;
          const rCircle = range > 0 ? {
            cx: ucx,
            cy: g.y + (master.row + 0.5) * g.cell,
            r: range * g.cell
          } : null;

          if (master.type === 'beast') {
            const info = describeBeast(master.beastId, master.level, master.xp, master.xpNeed, onFudi, master.divineWeapon, master.taotieBonus, master.polishBonus, master.buffRangePerm);
            return Object.assign(info, { anchorX: ucx, anchorY: cy, rangeCircle: rCircle });
          }
          if (master.type === 'base') {
            const info = describeBaseUnit(master.unitId, master.star, onFudi, master.polishBonus, master.buffRangePerm);
            return Object.assign(info, { anchorX: ucx, anchorY: cy, rangeCircle: rCircle });
          }
          if (master.type === 'beast_part') {
            const info = describeBeastChar(master.char);
            return Object.assign(info, { anchorX: cx, anchorY: cy });
          }
          if (master.type === 'tool') {
            return {
              pillText: '铲子 · 挖岩石变空地',
              badgeColor: '#4a6572',
              anchorX: cx,
              anchorY: cy
            };
          }
        }

        if (cell.fudi) {
          return {
            pillText: '★ 宝地 · 攻速+25% 经验+50%',
            badgeColor: '#c9780e',
            anchorX: cx,
            anchorY: cy
          };
        }

        return null;
      }

      // 3. 抽卡区 5 个卡槽
      if (hit.kind === 'bench') {
        const card = sim.bench[hit.index];
        const br = this.hitZones.bench[hit.index];
        const ax = br ? (br.x + br.w * 0.5) : px;
        const ay = br ? br.y : this.layout.benchBar.y;
        if (!card) {
          return null;
        }
        if (card.kind === 'tool') {
          return {
            pillText: '铲子 · 挖岩石变空地',
            badgeColor: '#4a6572',
            anchorX: ax,
            anchorY: ay
          };
        }
        if (card.kind === 'base') {
          const info = describeBaseUnit(card.unitId, card.star || 1, false, card.polishBonus, card.buffRangePerm);
          return info ? Object.assign(info, { anchorX: ax, anchorY: ay }) : null;
        }
        if (card.kind === 'beast_part') {
          return Object.assign(describeBeastChar(card.char), { anchorX: ax, anchorY: ay });
        }
        if (card.kind === 'beast_whole') {
          const info = describeBeast(card.beastId, card.level, card.xp, card.xpNeed, false, card.divineWeapon, card.taotieBonus, card.polishBonus, card.buffRangePerm);
          return info ? Object.assign(info, { anchorX: ax, anchorY: ay }) : null;
        }
      }

      // 4. 底部按钮与中部效果栏
      if (hit.kind === 'active_talisman' && sim.activeTalisman) {
        const t = sim.activeTalisman;
        return {
          title: t.name,
          badge: sim.talismanCd <= 0 ? '可释放' : (sim.talismanCd.toFixed(1) + 's'),
          badgeColor: '#7d3c98',
          stats: t.shortDesc || t.desc,
          lines: [],
          anchorX: px,
          anchorY: this.layout.actionBar.y
        };
      }
      if (hit.kind === 'passive_talisman' && sim.passiveTalisman) {
        const p = sim.passiveTalisman;
        return {
          title: p.name,
          badge: '被动',
          badgeColor: '#1e8449',
          stats: p.shortDesc || p.desc,
          lines: [],
          anchorX: px,
          anchorY: this.layout.actionBar.y
        };
      }
      if (hit.kind === 'modifier_info' && setup && setup.modifier) {
        const m = setup.modifier;
        return {
          title: m.name,
          badge: '词条',
          badgeColor: '#7d3c98',
          stats: m.shortDesc || m.desc,
          lines: [],
          anchorX: px,
          anchorY: this.layout.centerBar.y
        };
      }
      if (hit.kind === 'recycle') {
        return {
          pillText: '卖掉 · 普+1 字+2 兽+(5+等级)',
          badgeColor: '#c96f18',
          anchorX: px,
          anchorY: this.layout.benchBar.y
        };
      }
      if (hit.kind === 'summon') {
        const fullCost = sim.getSummonCost();
        return {
          pillText: '抽卡 · 5张 ' + fullCost + '金（满槽点换一批）',
          badgeColor: '#c96f18',
          anchorX: px,
          anchorY: this.layout.actionBar.y
        };
      }

      // 5. 对手小棋盘上的单位查看
      if (hit.kind === 'opp_cell' && state.oppSnapshot && state.oppSnapshot.grid) {
        const ax = og.x + (hit.col + 0.5) * og.cell;
        const ay = og.y + (hit.row + 0.5) * og.cell;
        for (const item of state.oppSnapshot.grid) {
          if (!item.unit) continue;
          const matchCell = (item.c === hit.col && item.r === hit.row) ||
            (item.unit.t === 'B' && item.r === hit.row && item.c + 1 === hit.col);
          if (matchCell) {
            if (item.unit.t === 'B') {
              const info = describeBeast(item.unit.id, item.unit.lv || 1, null, 0, item.f, false, 0, 0, 0);
              if (info) return Object.assign(info, { anchorX: ax, anchorY: ay });
            } else if (item.unit.t === 'b') {
              const info = describeBaseUnit(item.unit.id, item.unit.s || 1, item.f, 0, 0);
              if (info) return Object.assign(info, { anchorX: ax, anchorY: ay });
            } else if (item.unit.t === 'p') {
              const info = describeBeastChar(item.unit.ch);
              return Object.assign(info, { anchorX: ax, anchorY: ay });
            }
          }
        }
        const cellItem = state.oppSnapshot.grid.find((it) => it.c === hit.col && it.r === hit.row);
        if (cellItem && cellItem.f) {
          return {
            pillText: '★ 宝地 · 攻速+25% 经验+50%',
            badgeColor: '#c9780e',
            anchorX: ax,
            anchorY: ay
          };
        }
      }

      return null;
    }

    isMasterOnFudi(sim, master) {
      if (!master || !sim) return false;
      const r = master.row;
      const c = master.col;
      if (sim.cells[r] && sim.cells[r][c] && sim.cells[r][c].fudi) return true;
      if (master.type === 'beast' && sim.cells[r] && sim.cells[r][c + 1] && sim.cells[r][c + 1].fudi) return true;
      return false;
    }

    render(state) {
      if (!this.layout) this._computeLayout(0, 0);
      this.time = performance.now() * 0.001;
      const activeCard = state.getActiveHeldCard ? state.getActiveHeldCard() : null;
      this._actionHints = this._computeActionableHints(state.selfSim, activeCard);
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
      this._drawInspectTooltipCard(ctx, state);

      ctx.restore();
    }

    _drawBackground(ctx, state) {
      const { W, H } = this.layout;
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#fcfaf4');
      grad.addColorStop(0.48, '#f3f7f4');
      grad.addColorStop(1, '#f1eada');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // 远山青绿淡墨剪影（极浅留白长卷底韵，不抢视线）
      ctx.save();
      ctx.fillStyle = 'rgba(130, 174, 152, 0.06)';
      ctx.beginPath();
      ctx.moveTo(0, H * 0.16);
      ctx.quadraticCurveTo(W * 0.28, H * 0.10, W * 0.56, H * 0.15);
      ctx.quadraticCurveTo(W * 0.82, H * 0.19, W, H * 0.12);
      ctx.lineTo(W, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();

      // Subtle classical cloud/grid watermark lines
      ctx.strokeStyle = 'rgba(176, 154, 112, 0.075)';
      ctx.lineWidth = 1;
      for (let y = 36; y < H; y += 44) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // 宣纸微洒金箔星点
      ctx.fillStyle = 'rgba(208, 162, 72, 0.16)';
      for (let i = 0; i < 18; i++) {
        const gx = ((i * 73 + 29) % 97) / 97 * W;
        const gy = ((i * 131 + 17) % 89) / 89 * H;
        const gr = (i % 3 === 0) ? 1.5 : 1.0;
        ctx.fillRect(gx, gy, gr, gr);
      }
      ctx.restore();
    }

    _computeActionableHints(sim, activeCard) {
      const boardUids = new Set();
      const benchSlots = new Set();
      if (!sim || !sim.cells) return { boardUids, benchSlots, emph: false };

      const maxStar = SHZ.MAX_STAR || 6;
      const maxBeastLv = SHZ.MAX_BEAST_LEVEL || 10;
      const boardBases = [];
      const boardParts = [];
      const boardBeasts = [];
      let hasOpenHorizontal2 = false;

      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = sim.cells[r][c];
          if (!cell) continue;
          if (
            c + 1 < SHZ.GRID_COLS &&
            cell.unlocked && !cell.isRoad && cell.craterTimer <= 0 &&
            sim.cells[r][c + 1] && sim.cells[r][c + 1].unlocked && !sim.cells[r][c + 1].isRoad && sim.cells[r][c + 1].craterTimer <= 0
          ) {
            const uL = cell.unit;
            const uR = sim.cells[r][c + 1].unit;
            const leftIsBeast = uL && (uL.type === 'beast' || uL.type === 'beast_right');
            const rightIsBeast = uR && (uR.type === 'beast' || uR.type === 'beast_right');
            if (!leftIsBeast && !rightIsBeast) hasOpenHorizontal2 = true;
          }
          const u = cell.unit;
          if (!u || u.type === 'beast_right') continue;
          if (u.type === 'base') boardBases.push(u);
          else if (u.type === 'beast_part') boardParts.push(u);
          else if (u.type === 'beast') boardBeasts.push(u);
        }
      }

      const canFuseAtCell = (c, r) => {
        if (c < 0 || c >= SHZ.GRID_COLS || r < 0 || r >= SHZ.GRID_ROWS) return false;
        const cl = sim.cells[r] && sim.cells[r][c];
        if (!cl || !cl.unlocked || cl.isRoad || cl.craterTimer > 0) return false;
        if (cl.unit && (cl.unit.type === 'beast' || cl.unit.type === 'beast_right')) return false;
        return true;
      };

      if (activeCard) {
        const aKind = activeCard.kind || activeCard.type;
        const aStar = activeCard.star || 1;
        const aUid = activeCard.uid;

        if (aKind === 'base' && aStar < maxStar) {
          for (const u of boardBases) {
            if (u.uid !== aUid && u.unitId === activeCard.unitId && (u.star || 1) === aStar) {
              boardUids.add(u.uid);
            }
          }
          for (let i = 0; i < sim.bench.length; i++) {
            const c = sim.bench[i];
            if (c && c.uid !== aUid && c.kind === 'base' && c.unitId === activeCard.unitId && (c.star || 1) === aStar) {
              benchSlots.add(i);
            }
          }
        } else if (aKind === 'beast_part') {
          const ch = activeCard.char;
          for (const b of boardBeasts) {
            const def = SHZ.BEAST_MAP[b.beastId];
            if (def && b.level < maxBeastLv && def.chars.includes(ch)) {
              boardUids.add(b.uid);
            }
          }
          for (let i = 0; i < sim.bench.length; i++) {
            const c = sim.bench[i];
            if (!c || c.uid === aUid) continue;
            if (c.kind === 'beast_whole' && (c.level || 1) < maxBeastLv) {
              const def = SHZ.BEAST_MAP[c.beastId];
              if (def && def.chars.includes(ch)) benchSlots.add(i);
            } else if (c.kind === 'beast_part' && hasOpenHorizontal2) {
              if (sim._findMatchingBeastOrdered(c.char, ch) || sim._findMatchingBeastOrdered(ch, c.char)) {
                benchSlots.add(i);
              }
            }
          }
          for (const u of boardParts) {
            if (u.uid === aUid) continue;
            if (
              (sim._findMatchingBeastOrdered(u.char, ch) && canFuseAtCell(u.col + 1, u.row)) ||
              (sim._findMatchingBeastOrdered(ch, u.char) && canFuseAtCell(u.col - 1, u.row))
            ) {
              boardUids.add(u.uid);
            }
          }
        } else if ((aKind === 'beast' || aKind === 'beast_whole') && (activeCard.level || 1) < maxBeastLv) {
          const def = SHZ.BEAST_MAP[activeCard.beastId];
          if (def) {
            for (const u of boardParts) {
              if (def.chars.includes(u.char)) boardUids.add(u.uid);
            }
            for (let i = 0; i < sim.bench.length; i++) {
              const c = sim.bench[i];
              if (c && c.kind === 'beast_part' && def.chars.includes(c.char)) benchSlots.add(i);
            }
          }
        }
        return { boardUids, benchSlots, emph: true };
      }

      // 常驻静态检测：所有可二合一升星、可左右拼合神兽、可吞字升级的棋子与手牌
      const baseGroups = new Map();
      for (const u of boardBases) {
        const st = u.star || 1;
        if (st >= maxStar) continue;
        const k = u.unitId + ':' + st;
        if (!baseGroups.has(k)) baseGroups.set(k, []);
        baseGroups.get(k).push({ src: 'board', uid: u.uid });
      }
      for (let i = 0; i < sim.bench.length; i++) {
        const c = sim.bench[i];
        if (!c || c.kind !== 'base') continue;
        const st = c.star || 1;
        if (st >= maxStar) continue;
        const k = c.unitId + ':' + st;
        if (!baseGroups.has(k)) baseGroups.set(k, []);
        baseGroups.get(k).push({ src: 'bench', idx: i });
      }
      for (const list of baseGroups.values()) {
        if (list.length >= 2) {
          for (const it of list) {
            if (it.src === 'board') boardUids.add(it.uid);
            else benchSlots.add(it.idx);
          }
        }
      }

      const allParts = [];
      for (const u of boardParts) {
        allParts.push({ src: 'board', uid: u.uid, char: u.char, col: u.col, row: u.row });
      }
      for (let i = 0; i < sim.bench.length; i++) {
        const c = sim.bench[i];
        if (c && c.kind === 'beast_part') {
          allParts.push({ src: 'bench', idx: i, uid: c.uid, char: c.char });
        }
      }

      const markPart = (p) => {
        if (p.src === 'board') boardUids.add(p.uid);
        else benchSlots.add(p.idx);
      };

      for (const b of boardBeasts) {
        if (b.level >= maxBeastLv) continue;
        const def = SHZ.BEAST_MAP[b.beastId];
        if (!def) continue;
        for (const p of allParts) {
          if (def.chars.includes(p.char)) {
            boardUids.add(b.uid);
            markPart(p);
          }
        }
      }
      for (let i = 0; i < sim.bench.length; i++) {
        const c = sim.bench[i];
        if (!c || c.kind !== 'beast_whole' || (c.level || 1) >= maxBeastLv) continue;
        const def = SHZ.BEAST_MAP[c.beastId];
        if (!def) continue;
        for (const p of allParts) {
          if (def.chars.includes(p.char)) {
            benchSlots.add(i);
            markPart(p);
          }
        }
      }

      for (let i = 0; i < allParts.length; i++) {
        for (let j = 0; j < allParts.length; j++) {
          if (i === j) continue;
          const pL = allParts[i];
          const pR = allParts[j];
          if (!sim._findMatchingBeastOrdered(pL.char, pR.char)) continue;
          const canFuseNow =
            (pL.src === 'board' && canFuseAtCell(pL.col + 1, pL.row)) ||
            (pR.src === 'board' && canFuseAtCell(pR.col - 1, pR.row)) ||
            hasOpenHorizontal2;
          if (canFuseNow) {
            markPart(pL);
            markPart(pR);
          }
        }
      }

      return { boardUids, benchSlots, emph: false };
    }

    _drawBounceArrow(ctx, ax, ay, emph, phase) {
      const bob = Math.sin(this.time * (emph ? 9.0 : 6.0) + (phase || 0)) * (emph ? 3.0 : 2.1);
      const sc = emph ? 1.12 : 1.0;
      ctx.save();
      ctx.translate(ax, ay + bob);
      ctx.scale(sc, sc);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -6.2);
      ctx.lineTo(4.9, -0.6);
      ctx.lineTo(2.1, -0.6);
      ctx.lineTo(2.1, 4.8);
      ctx.lineTo(-2.1, 4.8);
      ctx.lineTo(-2.1, -0.6);
      ctx.lineTo(-4.9, -0.6);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 253, 246, 0.97)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      const aGrad = ctx.createLinearGradient(0, -6.2, 0, 4.8);
      aGrad.addColorStop(0, emph ? '#45ea8f' : '#36d97e');
      aGrad.addColorStop(1, emph ? '#138a47' : '#189a52');
      ctx.fillStyle = aGrad;
      ctx.fill();
      // 翠玉切面细高光
      ctx.beginPath();
      ctx.moveTo(0, -4.8);
      ctx.lineTo(-2.8, -1.2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.restore();
    }

    _drawTopBar(ctx, state) {
      const tb = this.layout.topBar;
      // Exit button
      const exitRect = { x: tb.x, y: tb.y + 2, w: 48, h: tb.h - 4 };
      this.hitZones.exitBtn = exitRect;
      fillRoundRect(ctx, exitRect.x, exitRect.y, exitRect.w, exitRect.h, 8, 'rgba(255,255,255,0.88)');
      strokeRoundRect(ctx, exitRect.x, exitRect.y, exitRect.w, exitRect.h, 8, 'rgba(196,180,148,0.55)', 1);
      ctx.fillStyle = '#3b4642';
      ctx.font = '600 11.5px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('←大厅', exitRect.x + exitRect.w * 0.5, exitRect.y + exitRect.h * 0.5);

      // Right buttons: Pause, Guide & Mute
      const muteRect = { x: tb.x + tb.w - 32, y: tb.y + 2, w: 32, h: tb.h - 4 };
      const guideRect = { x: muteRect.x - 48, y: tb.y + 2, w: 44, h: tb.h - 4 };
      const pauseRect = { x: guideRect.x - 56, y: tb.y + 2, w: 52, h: tb.h - 4 };
      this.hitZones.muteBtn = muteRect;
      this.hitZones.guideBtn = guideRect;
      this.hitZones.pauseBtn = pauseRect;

      fillRoundRect(
        ctx,
        pauseRect.x,
        pauseRect.y,
        pauseRect.w,
        pauseRect.h,
        8,
        state.paused ? '#fff3d6' : 'rgba(255,255,255,0.88)'
      );
      strokeRoundRect(
        ctx,
        pauseRect.x,
        pauseRect.y,
        pauseRect.w,
        pauseRect.h,
        8,
        state.paused ? '#df9124' : 'rgba(196,180,148,0.55)',
        state.paused ? 1.6 : 1
      );
      ctx.fillStyle = state.paused ? '#b35c09' : '#2d3733';
      ctx.font = 'bold 11.5px ' + FONT_UI;
      ctx.fillText(state.paused ? '▶继续' : '⏸暂停', pauseRect.x + pauseRect.w * 0.5, pauseRect.y + pauseRect.h * 0.5);

      fillRoundRect(ctx, guideRect.x, guideRect.y, guideRect.w, guideRect.h, 8, '#e8f4ee');
      strokeRoundRect(ctx, guideRect.x, guideRect.y, guideRect.w, guideRect.h, 8, '#b6dccb', 1);
      ctx.fillStyle = '#1b684e';
      ctx.font = '600 11.5px ' + FONT_UI;
      ctx.fillText('图鉴', guideRect.x + guideRect.w * 0.5, guideRect.y + guideRect.h * 0.5);

      fillRoundRect(ctx, muteRect.x, muteRect.y, muteRect.w, muteRect.h, 8, 'rgba(255,255,255,0.88)');
      strokeRoundRect(ctx, muteRect.x, muteRect.y, muteRect.w, muteRect.h, 8, 'rgba(196,180,148,0.55)', 1);
      ctx.fillStyle = SHZ.sfx.muted ? '#95a5a6' : '#f1c40f';
      ctx.font = '14px ' + FONT_UI;
      ctx.fillText(SHZ.sfx.muted ? '🔇' : '🔊', muteRect.x + muteRect.w * 0.5, muteRect.y + muteRect.h * 0.5);

      // Center Room / Mode Pill
      const pillX = exitRect.x + exitRect.w + 5;
      const pillW = Math.max(70, pauseRect.x - pillX - 5);
      const pillRect = { x: pillX, y: tb.y + 2, w: pillW, h: tb.h - 4 };
      this.hitZones.roomPill = pillRect;
      fillRoundRect(ctx, pillRect.x, pillRect.y, pillRect.w, pillRect.h, 8, 'rgba(255,255,255,0.82)');
      strokeRoundRect(ctx, pillRect.x, pillRect.y, pillRect.w, pillRect.h, 8, 'rgba(196,180,148,0.45)', 1);

      let statusDot = '#27ae60';
      let label = state.setup.map.name;
      if (state.mode === 'pvp') {
        if (state.netState === 'connected') statusDot = '#27ae60';
        else if (state.netState === 'reconnecting' || state.netState === 'connecting') statusDot = '#f39c12';
        else statusDot = '#e74c3c';
        label = '房' + state.roomCode + (state.peerOnline ? '·在线(点复制)' : '·重连中');
      }

      ctx.beginPath();
      ctx.arc(pillRect.x + 12, pillRect.y + pillRect.h * 0.5, 4, 0, Math.PI * 2);
      ctx.fillStyle = statusDot;
      ctx.fill();

      ctx.fillStyle = '#2b3531';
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
      ctx.fillStyle = '#5c6964';
      ctx.font = '600 11.5px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const oppTitle = state.mode === 'pvp' ? '对手阵地 · 实时镜像' : ('对手阵地 · ' + state.aiLabel);
      ctx.fillText(oppTitle, og.x, oh.y + oh.h * 0.5);

      if (snap) {
        const heartsStr = '❤'.repeat(Math.max(0, snap.hp)) + '♡'.repeat(Math.max(0, (snap.maxHp || 5) - snap.hp));
        ctx.fillStyle = '#d63031';
        ctx.font = '12px ' + FONT_UI;
        ctx.textAlign = 'right';
        const shieldTxt = snap.shields > 0 ? ' 🛡×' + snap.shields : '';
        ctx.fillText(heartsStr + shieldTxt, og.x + og.w, oh.y + oh.h * 0.5);
      }

      // Opponent mini-grid background
      const map = state.setup.map;
      fillRoundRect(ctx, og.x - 2, og.y - 2, og.w + 4, og.h + 4, 8, '#e6ede8');
      const targetHighlight = state.targetingMode === 'enemy_unit';
      strokeRoundRect(
        ctx,
        og.x - 2,
        og.y - 2,
        og.w + 4,
        og.h + 4,
        8,
        targetHighlight ? '#00a8a3' : 'rgba(182, 166, 134, 0.55)',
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
            // 对手未挖开的深色岩石块
            fillRoundRect(ctx, cx + 1.5, cy + 2, og.cell - 3, og.cell - 3, 3, '#b8c3cc');
            fillRoundRect(ctx, cx + 2, cy + 1.5, og.cell - 4, og.cell - 4.5, 3, '#738290');
          } else {
            // 对手已解锁的可放置亮色格
            fillRoundRect(ctx, cx + 1, cy + 1, og.cell - 2, og.cell - 2, 3, item.f ? 'rgba(255, 224, 120, 0.58)' : 'rgba(88, 214, 141, 0.28)');
            strokeRoundRect(ctx, cx + 1, cy + 1, og.cell - 2, og.cell - 2, 3, item.f ? '#d98e16' : 'rgba(46, 168, 102, 0.50)', 0.8);
          }
          if (item.unit) {
            if (item.unit.t === 'B') {
              beastItems.push(item);
            } else if (item.unit.t === 'b') {
              const def = SHZ.BASE_UNITS[item.unit.id] || { color: '#2c3e50' };
              this._drawMiniTile(ctx, cx + 1.5, cy + 1.5, og.cell - 3, og.cell - 3, item.unit.ch, def.color, item.unit.s, false, item.unit.frz, item.unit.id);
            } else if (item.unit.t === 'p') {
              this._drawMiniTile(ctx, cx + 1.5, cy + 1.5, og.cell - 3, og.cell - 3, item.unit.ch, '#8e44ad', 0, true, false, null);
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
          fillRoundRect(ctx, bx, by, bw, bh, 4, isGold ? '#fff3d1' : '#f6ecfc');
          strokeRoundRect(ctx, bx, by, bw, bh, 4, isGold ? '#d48806' : '#8e44ad', 1.3);
          ctx.fillStyle = isGold ? '#8a4604' : '#522173';
          ctx.font = 'bold ' + Math.max(9, Math.floor(og.cell * 0.52)) + 'px ' + FONT_SERIF;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(bDef.name, bx + bw * 0.5, by + bh * 0.53);
          if (item.unit.frz) {
            fillRoundRect(ctx, bx, by, bw, bh, 4, 'rgba(129, 236, 236, 0.45)');
          }
          if (targetHighlight) {
            strokeRoundRect(ctx, bx - 1, by - 1, bw + 2, bh + 2, 5, '#00a8a3', 1.8);
          }
        }

        // Opponent moving mobs（纯汉字行军，无外圈圆底托）
        if (snap.mobs) {
          for (const m of snap.mobs) {
            const pos = this._interpPathPos(map.path, m.p);
            const mx = og.x + (pos.x + 0.5) * og.cell;
            const my = og.y + (pos.y + 0.5) * og.cell;
            const rad = m.B ? og.cell * 0.46 : og.cell * 0.34;
            ctx.save();
            ctx.beginPath();
            ctx.ellipse(mx, my + rad * 0.70, rad * 0.65, rad * 0.22, 0, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(22, 30, 26, 0.18)';
            ctx.fill();

            ctx.font = 'bold ' + Math.max(9, Math.floor(og.cell * (m.B ? 0.74 : 0.58))) + 'px ' + FONT_SERIF;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = m.B ? '#ffd700' : 'rgba(255, 253, 246, 0.96)';
            ctx.lineWidth = m.B ? 2.6 : 2.2;
            ctx.strokeText(m.ch, mx, my + 0.5);
            ctx.fillStyle = m.st ? '#1f618d' : (m.B ? (m.c || '#922b21') : '#1e272e');
            ctx.fillText(m.ch, mx, my + 0.5);

            // Tiny HP bar
            const bw = rad * 1.85;
            fillRoundRect(ctx, mx - bw * 0.5, my - rad - 3.5, bw, 2.4, 1.2, 'rgba(20, 26, 24, 0.62)');
            if ((m.hr || 0) > 0) {
              fillRoundRect(ctx, mx - bw * 0.5, my - rad - 3.5, Math.max(1.5, bw * (m.hr || 0)), 2.4, 1.2, m.B ? '#f1c40f' : '#ff5252');
            }
            ctx.restore();
          }
        }
      }

      if (targetHighlight) {
        fillRoundRect(ctx, og.x + 8, og.y + 4, og.w - 16, 20, 6, 'rgba(0, 206, 201, 0.88)');
        ctx.fillStyle = '#0b191e';
        ctx.font = 'bold 11px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText('🎯 点选对手单位冰冻（或再点技能自动冻最强的）', og.x + og.w * 0.5, og.y + 14);
      }

      // Opponent Right Side Info Card
      fillRoundRect(ctx, sp.x, sp.y, sp.w, sp.h, 9, 'rgba(255,255,255,0.86)');
      strokeRoundRect(ctx, sp.x, sp.y, sp.w, sp.h, 9, 'rgba(198,182,150,0.52)', 1);
      if (snap) {
        const oppAct = SHZ.ACTIVE_TALISMANS.find((t) => t.id === snap.actId);
        const oppPas = SHZ.PASSIVE_TALISMANS.find((t) => t.id === snap.pasId);
        let yy = sp.y + 14;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#7b8782';
        ctx.font = '10.5px ' + FONT_UI;
        ctx.fillText('对手技能', sp.x + 7, yy);
        yy += 16;
        ctx.fillStyle = '#a85a08';
        ctx.font = 'bold 11.5px ' + FONT_UI;
        ctx.fillText('⚡' + (oppAct ? oppAct.name : '未选'), sp.x + 7, yy, sp.w - 12);
        yy += 15;
        ctx.fillStyle = '#1c7557';
        ctx.font = '11px ' + FONT_UI;
        ctx.fillText('◈' + (oppPas ? oppPas.name : '未选'), sp.x + 7, yy, sp.w - 12);
        yy += 18;
        ctx.fillStyle = '#38443f';
        ctx.font = '11px ' + FONT_UI;
        ctx.fillText('🪙 金币 ' + Math.floor(snap.spirit || 0), sp.x + 7, yy, sp.w - 12);
        yy += 15;
        ctx.fillText('⚔ 击败 ' + (snap.kills || 0), sp.x + 7, yy, sp.w - 12);
        yy += 15;
        ctx.fillStyle = '#b56708';
        ctx.fillText('🐉 神兽 ' + ((snap.beasts && snap.beasts.length) || 0) + ' 只', sp.x + 7, yy, sp.w - 12);
      }
    }

    _drawCenterBar(ctx, state) {
      const cb = this.layout.centerBar;
      const sim = state.selfSim;

      // Emote button on right
      const emoteRect = { x: cb.x + cb.w - 40, y: cb.y + 1, w: 40, h: cb.h - 2 };
      this.hitZones.emoteBtn = emoteRect;
      fillRoundRect(ctx, emoteRect.x, emoteRect.y, emoteRect.w, emoteRect.h, 7, 'rgba(255,255,255,0.88)');
      strokeRoundRect(ctx, emoteRect.x, emoteRect.y, emoteRect.w, emoteRect.h, 7, 'rgba(196,180,148,0.55)', 1);
      ctx.fillStyle = '#2d3733';
      ctx.font = '14px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💬', emoteRect.x + emoteRect.w * 0.5, emoteRect.y + emoteRect.h * 0.5);

      // Wave badge on left
      const waveW = 122;
      const waveRect = { x: cb.x, y: cb.y + 1, w: waveW, h: cb.h - 2 };
      const isBossWave = sim.wave > 0 && sim.wave % 4 === 0;
      fillRoundRect(ctx, waveRect.x, waveRect.y, waveRect.w, waveRect.h, 7, isBossWave ? '#fdecea' : '#e7f2f8');
      strokeRoundRect(ctx, waveRect.x, waveRect.y, waveRect.w, waveRect.h, 7, isBossWave ? '#eb9b93' : '#b2d4e8', 1);

      const waveCap = state.setup.endless ? '∞' : '16';
      const nextIn = Math.max(0, Math.ceil(sim.nextWaveTime - sim.elapsed));
      const waveLabel = sim.wave === 0
        ? '即将开波 ' + nextIn + 's'
        : ('第 ' + sim.wave + '/' + waveCap + ' 波 · ' + nextIn + 's');
      ctx.fillStyle = isBossWave ? '#b02a1e' : '#1b557a';
      ctx.font = 'bold 11.5px ' + FONT_UI;
      ctx.fillText(waveLabel, waveRect.x + waveRect.w * 0.5, waveRect.y + waveRect.h * 0.5);

      // Celestial Modifier pill in center
      const modX = waveRect.x + waveRect.w + 6;
      const modW = Math.max(80, emoteRect.x - modX - 6);
      const modRect = { x: modX, y: cb.y + 1, w: modW, h: cb.h - 2 };
      this.hitZones.modifierPill = modRect;
      fillRoundRect(ctx, modRect.x, modRect.y, modRect.w, modRect.h, 7, '#f5edf9');
      strokeRoundRect(ctx, modRect.x, modRect.y, modRect.w, modRect.h, 7, '#d5bce4', 1);
      ctx.fillStyle = '#5f2b7a';
      ctx.font = '600 11px ' + FONT_UI;
      ctx.fillText('词条 · ' + state.setup.modifier.name + ' ⓘ', modRect.x + modRect.w * 0.5, modRect.y + modRect.h * 0.5, modRect.w - 10);
    }

    _drawPlayerHud(ctx, state) {
      const sh = this.layout.selfHud;
      const sim = state.selfSim;

      ctx.textBaseline = 'middle';
      const cy = sh.y + sh.h * 0.5;

      // Hearts + Shields
      ctx.textAlign = 'left';
      const hearts = '❤'.repeat(Math.max(0, sim.hp)) + '♡'.repeat(Math.max(0, sim.maxHp - sim.hp));
      ctx.fillStyle = '#d63031';
      ctx.font = 'bold 13px ' + FONT_UI;
      const shieldStr = sim.shields > 0 ? '  🛡免伤盾×' + sim.shields : '';
      ctx.fillText('生命 ' + hearts + shieldStr, sh.x + 2, cy);

      // Gold coins badge on right
      ctx.textAlign = 'right';
      ctx.fillStyle = '#a85a06';
      ctx.font = 'bold 13.5px ' + FONT_UI;
      ctx.fillText('🪙 金币 ' + Math.floor(sim.spirit) + '   ⚔ ' + sim.kills, sh.x + sh.w - 2, cy);
    }

    _drawRoadLayer(ctx, gridRect, map, isMini) {
      const cSize = gridRect.cell;
      const path = map.path;

      // Base ground with subtle sunlit inner glow
      fillRoundRect(ctx, gridRect.x, gridRect.y, gridRect.w, gridRect.h, isMini ? 6 : 10, map.groundColor || '#dfeee6');
      if (!isMini) {
        const gGlow = ctx.createLinearGradient(gridRect.x, gridRect.y, gridRect.x, gridRect.y + gridRect.h);
        gGlow.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
        gGlow.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
        gGlow.addColorStop(1, 'rgba(180, 160, 118, 0.12)');
        fillRoundRect(ctx, gridRect.x, gridRect.y, gridRect.w, gridRect.h, 10, gGlow);
      }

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
      if (!isMini) {
        ctx.strokeStyle = 'rgba(62, 54, 40, 0.12)';
        ctx.lineWidth = cSize * 0.93;
        ctx.stroke();
      }
      ctx.strokeStyle = map.roadBorder || '#4c7c8c';
      ctx.lineWidth = cSize * 0.86;
      ctx.stroke();

      ctx.strokeStyle = map.roadColor || '#223e4a';
      ctx.lineWidth = cSize * 0.74;
      ctx.stroke();

      // Subtle stone / water-ripple joints along path cells
      if (!isMini) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = 1;
        for (let i = 1; i < path.length - 1; i++) {
          const px = gridRect.x + (path[i][0] + 0.5) * cSize;
          const py = gridRect.y + (path[i][1] + 0.5) * cSize;
          ctx.beginPath();
          ctx.arc(px, py, cSize * 0.26, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Subtle dashed spirit trail moving toward Sacred Tree
      ctx.setLineDash([Math.max(3, cSize * 0.16), Math.max(4, cSize * 0.22)]);
      ctx.lineDashOffset = -(this.time * (isMini ? 10 : 18));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.lineWidth = Math.max(1, cSize * 0.06);
      ctx.stroke();
      ctx.restore();

      // 起点旋涡阵眼 + 纯书法「妖」字（去球形贴纸感）
      const p0 = path[0];
      const sx = gridRect.x + (p0[0] + 0.5) * cSize;
      const sy = gridRect.y + (p0[1] + 0.5) * cSize;
      ctx.save();
      const pGrad = ctx.createRadialGradient(sx, sy, 1, sx, sy, cSize * 0.44);
      pGrad.addColorStop(0, 'rgba(91, 44, 111, 0.42)');
      pGrad.addColorStop(0.65, 'rgba(142, 68, 173, 0.18)');
      pGrad.addColorStop(1, 'rgba(142, 68, 173, 0)');
      ctx.beginPath();
      ctx.arc(sx, sy, cSize * 0.44, 0, Math.PI * 2);
      ctx.fillStyle = pGrad;
      ctx.fill();
      if (!isMini) {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(this.time * 1.8);
        ctx.strokeStyle = 'rgba(125, 60, 152, 0.48)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, cSize * 0.39, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.font = 'bold ' + Math.max(9, Math.floor(cSize * (isMini ? 0.52 : 0.48))) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 250, 242, 0.94)';
      ctx.lineWidth = isMini ? 2.2 : 3.4;
      ctx.strokeText('妖', sx, sy + 0.5);
      ctx.fillStyle = '#5b2c6f';
      ctx.fillText('妖', sx, sy + 0.5);
      ctx.restore();

      // 终点「基地」青玉金瓦镇守城阙（替代扁平绿按钮块）
      const pEnd = path[path.length - 1];
      const tx = gridRect.x + (pEnd[0] + 0.5) * cSize;
      const ty = gridRect.y + (pEnd[1] + 0.5) * cSize;
      ctx.save();
      const bw = cSize * 0.90;
      const bh = cSize * 0.58;
      const bx = tx - bw * 0.5;
      const by = ty - bh * 0.32;
      // 台基投影
      ctx.beginPath();
      ctx.ellipse(tx, by + bh + 1.5, bw * 0.48, cSize * 0.11, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(24, 42, 34, 0.20)';
      ctx.fill();
      // 青白玉石阶底座 + 温润青玉牌坊身
      const baseGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
      baseGrad.addColorStop(0, '#f4fbf7');
      baseGrad.addColorStop(0.5, '#d9f0e4');
      baseGrad.addColorStop(1, '#b8dfd0');
      fillRoundRect(ctx, bx, by, bw, bh, isMini ? 3 : 5, baseGrad);
      strokeRoundRect(ctx, bx, by, bw, bh, isMini ? 3 : 5, '#267859', isMini ? 1.1 : 1.6);
      // 顶部金瓦飞檐挑角
      ctx.beginPath();
      ctx.moveTo(bx - (isMini ? 2 : 4.5), by + 2);
      ctx.quadraticCurveTo(tx, by - (isMini ? 4.5 : 8.5), bx + bw + (isMini ? 2 : 4.5), by + 2);
      ctx.lineTo(bx + bw + (isMini ? 1 : 2), by + (isMini ? 4 : 6));
      ctx.quadraticCurveTo(tx, by - (isMini ? 1.5 : 3), bx - (isMini ? 1 : 2), by + (isMini ? 4 : 6));
      ctx.closePath();
      ctx.fillStyle = '#d98c14';
      ctx.fill();
      if (!isMini) {
        ctx.strokeStyle = '#fff5cc';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
      ctx.fillStyle = '#145a3e';
      ctx.font = 'bold ' + Math.max(7, Math.floor(cSize * (isMini ? 0.32 : 0.29))) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('基地', tx, by + bh * 0.58, bw - 2);
      ctx.restore();
    }

    _drawPlayerBoard(ctx, state) {
      const g = this.layout.selfGrid;
      const sim = state.selfSim;
      const cs = g.cell;

      ctx.save();
      if (sim.shakeTimer > 0 && !state.paused) {
        const damp = sim.shakeTimer / Math.max(0.01, sim.shakeMax || 0.16);
        const amp = (sim.shakeAmp || 2) * damp;
        const sx = Math.sin(this.time * 68) * amp;
        const sy = Math.cos(this.time * 53) * amp * 0.75;
        ctx.translate(sx, sy);
      }

      strokeRoundRect(ctx, g.x - 2, g.y - 2, g.w + 4, g.h + 4, 11, 'rgba(186, 168, 132, 0.60)', 1.5);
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
      const isHoldingPlaceable = Boolean(activeCard && !isHoldingChisel);

      // Pass 1: Non-road cells (locked rocks, unlocked plots, fudi, craters)
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = sim.cells[r][c];
          if (cell.isRoad) continue;
          const x = g.x + c * cs;
          const y = g.y + r * cs;

          if (!cell.unlocked) {
            // 未解锁山石格：温润石窝 + 错落多切面青黛太湖山石 + 苔点细节（每格形态自然微差）
            fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(186, 198, 206, 0.72)');
            strokeRoundRect(ctx, x + 2.5, y + 2.5, cs - 5, cs - 5, 6.5, 'rgba(128, 142, 152, 0.42)', 1);
            ctx.save();
            const rx = x + cs * 0.5;
            const ry = y + cs * 0.5;
            const rr = cs * 0.39;
            const rockVar = (c * 7 + r * 13) % 4;
            ctx.translate(rx, ry);
            // 石底柔和落地阴影
            ctx.beginPath();
            ctx.ellipse(1, rr * 0.62, rr * 0.88, rr * 0.32, 0, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(42, 54, 62, 0.22)';
            ctx.fill();
            if (rockVar === 1 || rockVar === 3) ctx.scale(-1, 1);
            if (rockVar >= 2) ctx.rotate(0.08);
            // 岩石阴影底座
            ctx.beginPath();
            ctx.moveTo(-rr * 0.85, rr * 0.52);
            ctx.lineTo(-rr * 0.94, -rr * 0.20);
            ctx.lineTo(-rr * 0.40, -rr * 0.86);
            ctx.lineTo(rr * 0.38, -rr * 0.84);
            ctx.lineTo(rr * 0.92, -rr * 0.22);
            ctx.lineTo(rr * 0.80, rr * 0.60);
            ctx.lineTo(rr * 0.08, rr * 0.80);
            ctx.closePath();
            ctx.fillStyle = '#677685';
            ctx.fill();
            ctx.lineWidth = 1.3;
            ctx.strokeStyle = '#465360';
            ctx.stroke();
            // 岩石左上受光切面
            ctx.beginPath();
            ctx.moveTo(-rr * 0.82, -rr * 0.16);
            ctx.lineTo(-rr * 0.36, -rr * 0.78);
            ctx.lineTo(rr * 0.32, -rr * 0.76);
            ctx.lineTo(rr * 0.12, -rr * 0.06);
            ctx.lineTo(-rr * 0.35, rr * 0.12);
            ctx.closePath();
            ctx.fillStyle = '#9aa8b5';
            ctx.fill();
            // 顶部细高光棱线
            ctx.beginPath();
            ctx.moveTo(-rr * 0.34, -rr * 0.75);
            ctx.lineTo(rr * 0.28, -rr * 0.73);
            ctx.strokeStyle = 'rgba(236, 242, 248, 0.65)';
            ctx.lineWidth = 1.1;
            ctx.stroke();
            // 石根青苔小点
            ctx.beginPath();
            ctx.arc(-rr * 0.52, rr * 0.48, rr * 0.14, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(78, 154, 106, 0.58)';
            ctx.fill();
            // 岩石裂纹线
            ctx.beginPath();
            ctx.moveTo(-rr * 0.20, -rr * 0.42);
            ctx.lineTo(rr * 0.08, -rr * 0.04);
            ctx.lineTo(-rr * 0.08, rr * 0.40);
            ctx.moveTo(rr * 0.08, -rr * 0.04);
            ctx.lineTo(rr * 0.42, rr * 0.18);
            ctx.strokeStyle = '#465360';
            ctx.lineWidth = 1.3;
            ctx.stroke();
            ctx.restore();

            if (isHoldingChisel) {
              const pulse = 0.45 + 0.35 * Math.sin(this.time * 6);
              fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(243, 156, 18, 0.22)');
              strokeRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(211, 84, 0, ' + pulse.toFixed(2) + ')', 2.4);
            }
          } else {
            // 已解锁可放置空地：温润内嵌青玉砖格 + 顶部高光釉边 + 四角细纹
            const plotBg = cell.fudi
              ? 'rgba(255, 232, 148, 0.62)'
              : (isHoldingPlaceable && !cell.unit ? 'rgba(82, 214, 142, 0.36)' : 'rgba(154, 230, 186, 0.32)');
            fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, plotBg);
            if (cell.fudi) {
              const fGrad = ctx.createRadialGradient(x + cs * 0.5, y + cs * 0.5, 2, x + cs * 0.5, y + cs * 0.5, cs * 0.5);
              fGrad.addColorStop(0, 'rgba(255, 250, 220, 0.72)');
              fGrad.addColorStop(1, 'rgba(243, 156, 18, 0.08)');
              fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, fGrad);
            } else {
              // 青玉砖上沿柔和亮釉线
              ctx.save();
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(x + 8, y + 3.2);
              ctx.lineTo(x + cs - 8, y + 3.2);
              ctx.stroke();
              ctx.restore();
            }
            strokeRoundRect(
              ctx,
              x + 2,
              y + 2,
              cs - 4,
              cs - 4,
              7,
              cell.fudi
                ? '#d98c14'
                : (isHoldingPlaceable && !cell.unit ? '#229954' : 'rgba(46, 168, 102, 0.44)'),
              cell.fudi ? 1.8 : 1.2
            );

            if (cell.fudi && !cell.unit) {
              const glint = 0.55 + 0.40 * Math.sin(this.time * 3.8 + c + r);
              ctx.save();
              ctx.globalAlpha = glint;
              ctx.fillStyle = '#f39c12';
              ctx.font = '9px ' + FONT_UI;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('✦', x + cs * 0.20, y + cs * 0.22);
              ctx.fillText('✦', x + cs * 0.80, y + cs * 0.78);
              ctx.restore();
              ctx.fillStyle = '#9a5406';
              ctx.font = 'bold ' + Math.floor(cs * 0.27) + 'px ' + FONT_SERIF;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('★宝地', x + cs * 0.5, y + cs * 0.52);
            } else if (!cell.unit && cell.craterTimer <= 0) {
              // 四角内敛细玉角纹（替代机械十字准星，既有呼吸留白又清晰提示空位）
              const m = 6.5;
              const tk = 3.5;
              ctx.save();
              ctx.strokeStyle = isHoldingPlaceable ? 'rgba(34, 153, 84, 0.68)' : 'rgba(46, 168, 102, 0.34)';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(x + m, y + m + tk); ctx.lineTo(x + m, y + m); ctx.lineTo(x + m + tk, y + m);
              ctx.moveTo(x + cs - m - tk, y + m); ctx.lineTo(x + cs - m, y + m); ctx.lineTo(x + cs - m, y + m + tk);
              ctx.moveTo(x + m, y + cs - m - tk); ctx.lineTo(x + m, y + cs - m); ctx.lineTo(x + m + tk, y + cs - m);
              ctx.moveTo(x + cs - m - tk, y + cs - m); ctx.lineTo(x + cs - m, y + cs - m); ctx.lineTo(x + cs - m, y + cs - m - tk);
              ctx.stroke();
              ctx.restore();
            }

            if (cell.craterTimer > 0) {
              fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(231, 76, 60, 0.26)');
              ctx.fillStyle = '#b02a1e';
              ctx.font = 'bold ' + Math.floor(cs * 0.28) + 'px ' + FONT_UI;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('裂' + Math.ceil(cell.craterTimer) + 's', x + cs * 0.5, y + cs * 0.5);
            }

            // Highlight adjacent Beast fusion spot when holding a matching beast_part!
            if (heldBeastChar && !cell.unit && cell.craterTimer <= 0) {
              const matchFromLeft = c > 0 && sim.cells[r][c - 1].unit && sim.cells[r][c - 1].unit.type === 'beast_part' &&
                sim._findMatchingBeastOrdered(sim.cells[r][c - 1].unit.char, heldBeastChar);
              const matchFromRight = c + 1 < SHZ.GRID_COLS && sim.cells[r][c + 1].unit && sim.cells[r][c + 1].unit.type === 'beast_part' &&
                sim._findMatchingBeastOrdered(heldBeastChar, sim.cells[r][c + 1].unit.char);
              const matchedB = matchFromLeft || matchFromRight;
              if (matchedB) {
                fillRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, 'rgba(46, 204, 113, 0.28)');
                strokeRoundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, 7, '#1e8449', 2.0);
                ctx.fillStyle = '#145a32';
                ctx.font = 'bold 10px ' + FONT_SERIF;
                ctx.textAlign = 'center';
                ctx.fillText('合' + matchedB.name, x + cs * 0.5, y + cs * 0.55);
                this._drawBounceArrow(ctx, x + cs * 0.82, y + cs * 0.26, true, c * 0.7 + r);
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
        ctx.ellipse(sx, sy + cs * 0.28, cs * 0.26, cs * 0.09, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20, 86, 130, 0.22)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, cs * 0.34, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(84, 198, 235, 0.22)';
        ctx.fill();
        ctx.font = 'bold ' + Math.floor(cs * 0.56) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#fffef6';
        ctx.lineWidth = 3.6;
        ctx.strokeText('卫', sx, sy + 1);
        ctx.fillStyle = '#0e6696';
        ctx.fillText('卫', sx, sy + 1);
        ctx.restore();
      }

      for (const e of sim.enemies) {
        this._drawEnemy(ctx, g, sim, e);
      }

      // Pass 3.5: 从文字本身发出的具象武器打击动画（刀劈、矛刺、弓箭、兽爪飞扑、神兽吐息等）
      if (sim.strikes && sim.strikes.length > 0) {
        this._drawUnitStrikes(ctx, g, sim.strikes);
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
          const prog = 1 - ratio;
          const rad = (f.radius || 1) * cs * (0.42 + (1 - Math.pow(1 - prog, 2.4)) * 0.68);
          ctx.beginPath();
          ctx.arc(rx, ry, Math.max(2, rad), 0, Math.PI * 2);
          ctx.strokeStyle = f.color || '#f1c40f';
          ctx.globalAlpha = ratio * 0.88;
          ctx.lineWidth = 1.6 + ratio * 2.2;
          ctx.stroke();
        } else if (f.kind === 'spark') {
          // 命中定向飞溅火花 + 瞬时亮白爆点
          const sx = g.x + (f.col + 0.5) * cs;
          const sy = g.y + (f.row + 0.5) * cs;
          const prog = 1 - ratio;
          const count = f.big ? 6 : 4;
          const baseAng = f.angle || 0;
          const seed = (f.seed || 0.3) * 6.28;
          ctx.translate(sx, sy);
          if (ratio > 0.55) {
            ctx.beginPath();
            ctx.arc(0, 0, (f.big ? 7.5 : 5.0) * ratio, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 252, 236, 0.90)';
            ctx.fill();
          }
          ctx.strokeStyle = f.color || '#ff9f43';
          ctx.lineCap = 'round';
          ctx.lineWidth = f.big ? 2.4 : 1.8;
          ctx.globalAlpha = Math.min(1, ratio * 1.45);
          for (let k = 0; k < count; k++) {
            const spread = ((k / (count - 1)) - 0.5) * 1.55 + Math.sin(seed + k * 2.1) * 0.18;
            const a = baseAng + spread;
            const rIn = cs * 0.08 + prog * cs * (f.big ? 0.28 : 0.18);
            const rOut = rIn + cs * (f.big ? 0.22 : 0.14) * ratio;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
            ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
            ctx.stroke();
          }
        } else if (f.kind === 'death_burst') {
          // 怪物击杀碎墨流金爆裂
          const bx = g.x + (f.col + 0.5) * cs;
          const by = g.y + (f.row + 0.5) * cs;
          const prog = 1 - ratio;
          const ease = 1 - Math.pow(1 - prog, 2.2);
          const maxR = cs * (f.isBoss ? 0.95 : 0.52);
          ctx.translate(bx, by);
          ctx.beginPath();
          ctx.arc(0, 0, maxR * (0.25 + ease * 0.78), 0, Math.PI * 2);
          ctx.strokeStyle = f.isBoss ? '#ffd700' : '#f39c12';
          ctx.globalAlpha = ratio * 0.82;
          ctx.lineWidth = f.isBoss ? 3.0 : 1.8;
          ctx.stroke();
          const shards = f.isBoss ? 10 : 6;
          const s0 = (f.seed || 0.2) * 6.28;
          for (let k = 0; k < shards; k++) {
            const a = s0 + (k / shards) * Math.PI * 2;
            const distR = maxR * ease * (0.65 + (k % 2) * 0.35);
            const px = Math.cos(a) * distR;
            const py = Math.sin(a) * distR;
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(a + prog * 2.5);
            ctx.globalAlpha = ratio * 0.92;
            ctx.fillStyle = (k % 2 === 0) ? '#f7dc6f' : (f.color || '#2c3e50');
            const sz = (f.isBoss ? 4.6 : 3.1) * ratio;
            ctx.fillRect(-sz * 0.5, -sz * 0.5, sz, sz);
            ctx.restore();
          }
        } else if (f.kind === 'coin_pop') {
          // 击杀蹦出旋转方孔小铜钱
          const prog = 1 - ratio;
          const cx = g.x + (f.col + 0.5 + (f.dx || 0) * prog) * cs;
          const hop = Math.sin(Math.min(1, prog * 1.15) * Math.PI) * cs * 0.46;
          const cy = g.y + (f.row + 0.32) * cs - hop - prog * 6;
          ctx.translate(cx, cy);
          ctx.globalAlpha = Math.min(1, ratio * 1.6);
          const spinX = Math.max(0.32, Math.abs(Math.cos(prog * Math.PI * 3)));
          ctx.save();
          ctx.scale(spinX, 1);
          ctx.beginPath();
          ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#f1c40f';
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = '#b77908';
          ctx.stroke();
          ctx.fillStyle = '#7e5109';
          ctx.fillRect(-1.7, -1.7, 3.4, 3.4);
          ctx.restore();
          ctx.font = 'bold 10.5px ' + FONT_UI;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(255, 253, 246, 0.94)';
          ctx.lineWidth = 2.6;
          ctx.strokeText('+' + (f.amount || 1), 7, 0);
          ctx.fillStyle = '#b86206';
          ctx.fillText('+' + (f.amount || 1), 7, 0);
        } else if (f.kind === 'rock_burst') {
          // 铲子挖碎岩石飞石颗粒
          const rx = g.x + (f.col + 0.5) * cs;
          const ry = g.y + (f.row + 0.5) * cs;
          const prog = 1 - ratio;
          ctx.translate(rx, ry);
          const s0 = (f.seed || 0.4) * 6.28;
          for (let k = 0; k < 7; k++) {
            const a = s0 + (k / 7) * Math.PI * 2;
            const d = cs * 0.48 * (1 - Math.pow(1 - prog, 2));
            const grav = prog * prog * 10;
            ctx.save();
            ctx.translate(Math.cos(a) * d, Math.sin(a) * d * 0.8 + grav - 4);
            ctx.rotate(prog * 4 + k);
            ctx.globalAlpha = ratio;
            ctx.fillStyle = f.fudi && k % 2 === 0 ? '#f1c40f' : '#7f8c8d';
            const sz = 4.2 * ratio + 1;
            ctx.fillRect(-sz * 0.5, -sz * 0.5, sz, sz * 0.8);
            ctx.restore();
          }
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
          const prog = 1 - ratio;
          const tx = g.x + (f.col + 0.5) * cs;
          const ty = g.y + (f.row + 0.5) * cs - (1 - Math.pow(1 - prog, 1.8)) * 18;
          const popScale = prog < 0.18 ? (0.85 + (prog / 0.18) * 0.42) : Math.max(1.0, 1.27 - (prog - 0.18) * 0.55);
          ctx.translate(tx, ty);
          ctx.scale(f.big ? popScale * 1.14 : popScale, f.big ? popScale * 1.14 : popScale);
          ctx.globalAlpha = Math.min(1, ratio * 1.45);
          ctx.font = (f.kind === 'text' ? 'bold 12.5px ' : (f.big ? 'bold 12.5px ' : 'bold 11px ')) + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(24, 28, 26, 0.86)';
          ctx.lineWidth = 3.1;
          ctx.strokeText(f.text, 0, 0);
          ctx.fillStyle = f.color || '#ffffff';
          ctx.fillText(f.text, 0, 0);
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

      // 暂停状态横幅提示（不遮挡棋盘，暂停期间依然可以查看、拖动调整阵型！）
      if (state.paused) {
        const pw = Math.min(g.w - 16, 268);
        const px = g.x + (g.w - pw) * 0.5;
        const py = g.y + g.h - 32;
        fillRoundRect(ctx, px, py, pw, 26, 13, 'rgba(255, 252, 244, 0.95)');
        strokeRoundRect(ctx, px, py, pw, 26, 13, '#df9124', 1.4);
        ctx.fillStyle = '#8f4d06';
        ctx.font = 'bold 11.5px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⏸ 已暂停 · 可自由调整棋盘，点右上「▶继续」恢复', g.x + g.w * 0.5, py + 13, pw - 14);
      }
      ctx.restore();
    }

    _drawUnitStrikes(ctx, g, strikes) {
      const cs = g.cell;
      for (const st of strikes) {
        const ox = g.x + (st.ox + 0.5) * cs;
        const oy = g.y + (st.oy + 0.5) * cs;
        const tx = typeof st.tx === 'number' ? g.x + (st.tx + 0.5) * cs : ox;
        const ty = typeof st.ty === 'number' ? g.y + (st.ty + 0.5) * cs : oy;
        const p = Math.max(0, Math.min(1, st.t));

        ctx.save();
        if (st.kind === 'blade_spin') {
          // 「大刀」圆心旋斩：以自身为圆心挥动大刀旋转一整圈（360°），覆盖周围所有怪物！
          const radPx = Math.max(cs * 1.1, (st.radius || 1.8) * cs * 0.92);
          const startAng = (st.angle || 0) - Math.PI * 0.35;
          const spinProg = Math.min(1, p * 1.18);
          const curAng = startAng + Math.PI * 2 * spinProg;
          const trailStart = Math.max(startAng, curAng - Math.PI * 1.45);

          // 旋风满圈半透明绯红刀气底环
          ctx.beginPath();
          ctx.arc(ox, oy, radPx * 0.88, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(231, 76, 60, 0.28)';
          ctx.globalAlpha = (1 - p) * 0.9;
          ctx.lineWidth = cs * 0.24;
          ctx.stroke();

          // 高速旋转的赤金弧形刀罡
          ctx.beginPath();
          ctx.arc(ox, oy, radPx * 0.92, trailStart, curAng);
          ctx.strokeStyle = st.color || '#e74c3c';
          ctx.globalAlpha = (1 - p) * 0.88;
          ctx.lineWidth = cs * 0.22;
          ctx.lineCap = 'round';
          ctx.stroke();

          // 金色内焰刀环
          ctx.beginPath();
          ctx.arc(ox, oy, radPx * 0.84, Math.max(trailStart, curAng - Math.PI * 1.05), curAng);
          ctx.strokeStyle = '#f8c471';
          ctx.globalAlpha = (1 - p) * 0.78;
          ctx.lineWidth = cs * 0.09;
          ctx.stroke();

          // 锋利寒光白刃外圈
          ctx.beginPath();
          ctx.arc(ox, oy, radPx * 0.96, Math.max(trailStart, curAng - Math.PI * 0.85), curAng);
          ctx.strokeStyle = '#fff9e6';
          ctx.globalAlpha = (1 - p) * 0.95;
          ctx.lineWidth = 3.0;
          ctx.stroke();

          // 外沿飞溅火星
          for (let k = 0; k < 4; k++) {
            const sa = curAng - k * 0.42;
            const sr = radPx * (0.94 + k * 0.03);
            ctx.beginPath();
            ctx.moveTo(ox + Math.cos(sa) * sr, oy + Math.sin(sa) * sr);
            ctx.lineTo(ox + Math.cos(sa - 0.16) * (sr + 5), oy + Math.sin(sa - 0.16) * (sr + 5));
            ctx.strokeStyle = '#ffe082';
            ctx.globalAlpha = (1 - p) * 0.82;
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }

          // 绕圆心360度挥舞的实体大刀刀身
          ctx.translate(ox, oy);
          ctx.rotate(curAng);
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.55);
          ctx.fillStyle = '#8e3b1b';
          ctx.fillRect(2, -2.2, 9, 4.4);
          ctx.beginPath();
          ctx.moveTo(11, -3);
          ctx.lineTo(radPx * 0.94, -6.5);
          ctx.quadraticCurveTo(radPx + 6, 1.5, radPx * 0.90, 6.5);
          ctx.lineTo(11, 3);
          ctx.closePath();
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#c0392b';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else if (st.kind === 'blade_cleave') {
          // 从「刃」字向外挥出一柄寒光长刀 + 月牙刀芒直劈目标！
          const distPx = Math.max(cs * 0.75, Math.hypot(tx - ox, ty - oy));
          const sweepStart = (st.angle || 0) - 1.15;
          const sweepEnd = (st.angle || 0) + 1.05;
          const curAng = sweepStart + (sweepEnd - sweepStart) * Math.min(1, p * 1.35);

          if (st.ult) {
            for (const echoR of [0.76, 1.14]) {
              ctx.beginPath();
              ctx.arc(ox, oy, distPx * echoR, sweepStart + 0.15, curAng - 0.08);
              ctx.strokeStyle = st.color || '#2ecc71';
              ctx.globalAlpha = (1 - p) * 0.46;
              ctx.lineWidth = cs * 0.12;
              ctx.lineCap = 'round';
              ctx.stroke();
            }
          }

          // 半透明扇形刀光残影（从刃字中心展开到怪物位置）
          ctx.beginPath();
          ctx.arc(ox, oy, distPx, sweepStart, curAng);
          ctx.strokeStyle = st.color || '#ff5252';
          ctx.globalAlpha = (1 - p) * 0.82;
          ctx.lineWidth = st.ult ? cs * 0.28 : cs * 0.18;
          ctx.lineCap = 'round';
          ctx.stroke();

          // 亮白刀锋外缘
          ctx.beginPath();
          ctx.arc(ox, oy, distPx + 2, Math.max(sweepStart, curAng - 0.85), curAng);
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = (1 - p) * 0.95;
          ctx.lineWidth = 2.6;
          ctx.stroke();

          // 实体大刀刀身（从字中心握柄伸向刀锋）
          ctx.translate(ox, oy);
          ctx.rotate(curAng);
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.5);
          ctx.fillStyle = '#8e44ad';
          ctx.fillRect(2, -2, 8, 4); // 刀柄
          ctx.beginPath();
          ctx.moveTo(10, -2.5);
          ctx.lineTo(distPx, -5.5);
          ctx.quadraticCurveTo(distPx + 7, 1, distPx - 3, 5.5);
          ctx.lineTo(10, 2.5);
          ctx.closePath();
          ctx.fillStyle = '#ecf0f1';
          ctx.fill();
          ctx.strokeStyle = st.color || '#c0392b';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        } else if (st.kind === 'spear_thrust') {
          // 从「矛」字笔直刺出一杆红缨银枪，刺穿整排怪物后收回！
          const lunge = p < 0.55 ? (p / 0.55) : (1 - (p - 0.55) / 0.45 * 0.55);
          const totalLen = (st.reach || 2.2) * cs * Math.max(0.25, lunge);
          ctx.translate(ox, oy);
          ctx.rotate(st.angle || 0);
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.6);

          // 破空突刺气浪线
          ctx.strokeStyle = st.color || '#85c1e9';
          ctx.lineWidth = cs * 0.16;
          ctx.lineCap = 'round';
          ctx.globalAlpha = (1 - p) * 0.45;
          ctx.beginPath();
          ctx.moveTo(cs * 0.2, 0);
          ctx.lineTo(totalLen, 0);
          ctx.stroke();

          // 实体木杆
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.7);
          ctx.strokeStyle = '#a0522d';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.max(8, totalLen - 13), 0);
          ctx.stroke();

          // 红缨
          ctx.fillStyle = '#e74c3c';
          ctx.beginPath();
          ctx.arc(Math.max(8, totalLen - 13), 0, 4.2, 0, Math.PI * 2);
          ctx.fill();

          // 银亮矛尖
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(totalLen + 5, 0);
          ctx.lineTo(totalLen - 12, -5.2);
          ctx.lineTo(totalLen - 9, 0);
          ctx.lineTo(totalLen - 12, 5.2);
          ctx.closePath();
          ctx.fill();

          // 枪尖寒芒十字星闪
          ctx.strokeStyle = '#fffef4';
          ctx.lineWidth = 1.6;
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.8);
          ctx.beginPath();
          ctx.moveTo(totalLen + 1, 0); ctx.lineTo(totalLen + 10, 0);
          ctx.moveTo(totalLen + 5.5, -4.2); ctx.lineTo(totalLen + 5.5, 4.2);
          ctx.stroke();
        } else if (st.kind === 'bow_shot') {
          // 檀木金胎弯弓崩弦 + 赤金羽箭破空飞向怪物！
          ctx.save();
          ctx.translate(ox, oy);
          ctx.rotate(st.angle || 0);
          ctx.globalAlpha = Math.max(0, 1 - p * 1.4);
          ctx.strokeStyle = '#8e420e';
          ctx.lineWidth = 3.0;
          ctx.beginPath();
          ctx.arc(4, 0, cs * 0.36, -1.05, 1.05);
          ctx.stroke();
          // 弓弦回弹
          const pull = (1 - Math.min(1, p * 3)) * -6;
          ctx.strokeStyle = '#fffdf6';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(4 + Math.cos(-1.05) * cs * 0.36, Math.sin(-1.05) * cs * 0.36);
          ctx.lineTo(4 + pull, 0);
          ctx.lineTo(4 + Math.cos(1.05) * cs * 0.36, Math.sin(1.05) * cs * 0.36);
          ctx.stroke();
          ctx.restore();

          // 飞行中的实体羽箭
          const ax = ox + (tx - ox) * p;
          const ay = oy + (ty - oy) * p;
          ctx.translate(ax, ay);
          ctx.rotate(st.angle || 0);
          // 箭尾流光
          ctx.strokeStyle = 'rgba(230, 126, 34, 0.72)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(-25, 0);
          ctx.lineTo(4, 0);
          ctx.stroke();
          // 箭杆与箭簇
          ctx.strokeStyle = '#f5cba7';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(-12, 0);
          ctx.lineTo(6, 0);
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(11, 0);
          ctx.lineTo(3, -4);
          ctx.lineTo(3, 4);
          ctx.closePath();
          ctx.fill();
          // 赤红尾羽
          ctx.strokeStyle = '#c0392b';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(-9, 0); ctx.lineTo(-14, -4);
          ctx.moveTo(-9, 0); ctx.lineTo(-14, 4);
          ctx.stroke();
        } else if (st.kind === 'beast_pounce') {
          // 从「兽」字腾空跃出一只金色巨爪，抛物线猛扑砸向目标地面！
          const jumpPhase = Math.min(1, p / 0.58);
          const arcH = Math.sin(jumpPhase * Math.PI) * cs * 0.68;
          const px = ox + (tx - ox) * jumpPhase;
          const py = oy + (ty - oy) * jumpPhase - arcH;

          // 起跳残影弧线（清晰标示从哪个「兽」字扑出来的！）
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.quadraticCurveTo((ox + tx) * 0.5, Math.min(oy, ty) - cs * 0.72, px, py);
          ctx.strokeStyle = st.color || '#f39c12';
          ctx.globalAlpha = (1 - p) * 0.75;
          ctx.lineWidth = 3.2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          // 空中/落地兽掌印
          ctx.save();
          ctx.translate(px, py);
          const scale = p < 0.58 ? (0.85 + jumpPhase * 0.35) : (1.25 - (p - 0.58) * 0.5);
          ctx.scale(scale, scale);
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.8);
          ctx.fillStyle = st.color || '#f39c12';
          ctx.beginPath();
          ctx.arc(0, 2, 6.5, 0, Math.PI * 2);
          ctx.fill();
          for (const [cxOff, cyOff] of [[-6, -6], [0, -8.5], [6, -6]]) {
            ctx.beginPath();
            ctx.arc(cxOff, cyOff, 3.0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();

          // 砸地冲击波 + 三道爪痕
          if (p >= 0.50) {
            const imp = (p - 0.50) / 0.50;
            const rad = (st.aoe || 1.15) * cs * (0.45 + imp * 0.60);
            ctx.beginPath();
            ctx.arc(tx, ty, rad, 0, Math.PI * 2);
            ctx.strokeStyle = st.color || '#f39c12';
            ctx.globalAlpha = (1 - imp) * 0.9;
            ctx.lineWidth = 3.0;
            ctx.stroke();
            ctx.lineWidth = 2.0;
            ctx.strokeStyle = '#fff5d6';
            for (let k = 0; k < 3; k++) {
              const fa = (st.angle || 0) + (k - 1) * 0.95;
              ctx.beginPath();
              ctx.moveTo(tx + Math.cos(fa) * 4, ty + Math.sin(fa) * 4);
              ctx.lineTo(tx + Math.cos(fa) * rad * 0.88, ty + Math.sin(fa) * rad * 0.88);
              ctx.stroke();
            }
          }
        } else if (st.kind === 'hoe_dig') {
          // 从「耕」字挥动小锄头刨地出金币
          const swing = Math.sin(p * Math.PI);
          ctx.translate(ox + 6, oy + 4);
          ctx.rotate(-0.7 + swing * 1.25);
          ctx.globalAlpha = Math.min(1, (1 - p) * 1.8);
          ctx.strokeStyle = '#a0522d';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(0, -cs * 0.38);
          ctx.stroke();
          ctx.strokeStyle = '#bdc3c7';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(0, -cs * 0.38);
          ctx.lineTo(-9, -cs * 0.30);
          ctx.stroke();
        } else if (st.kind === 'dragon_breath') {
          // 烛龙 / 应龙：从神兽牌匾喷涌而出的宽幅锥形烈焰/激流龙息！
          const len = (st.reach || 3.0) * cs * Math.min(1, p * 2.2);
          ctx.translate(ox, oy);
          ctx.rotate(st.angle || 0);
          ctx.globalAlpha = (1 - p) * 0.85;
          const halfW = (st.ult ? 0.44 : 0.26) * cs;
          ctx.beginPath();
          ctx.moveTo(8, -4);
          ctx.lineTo(len, -halfW);
          ctx.arc(len, 0, halfW, -Math.PI * 0.5, Math.PI * 0.5);
          ctx.lineTo(8, 4);
          ctx.closePath();
          ctx.fillStyle = st.color || '#ff793f';
          ctx.fill();
          ctx.strokeStyle = '#fff5d6';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(10, 0);
          ctx.lineTo(len, 0);
          ctx.stroke();
        } else if (st.kind === 'tiger_claw' || st.kind === 'fang_bite') {
          // 白虎利爪 / 饕餮巨口：从神兽扑向目标的三道裂空金爪或紫电巨颚！
          const curX = ox + (tx - ox) * Math.min(1, p * 1.6);
          const curY = oy + (ty - oy) * Math.min(1, p * 1.6);
          ctx.strokeStyle = st.color || '#feca57';
          ctx.globalAlpha = (1 - p) * 0.85;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.lineTo(curX, curY);
          ctx.stroke();

          ctx.translate(curX, curY);
          ctx.rotate(st.angle || 0);
          const sz = st.ult ? cs * 0.48 : cs * 0.32;
          ctx.lineWidth = st.ult ? 3.5 : 2.6;
          for (const dy of [-8, 0, 8]) {
            ctx.beginPath();
            ctx.moveTo(-sz * 0.6, dy - 4);
            ctx.quadraticCurveTo(0, dy, sz * 0.65, dy + 4);
            ctx.stroke();
          }
        } else if (st.kind === 'fire_feather' || st.kind === 'wind_gale') {
          // 朱雀火翎 / 毕方弹射 / 九尾狐火 / 鲲鹏风刃：从神兽飞射而出的流光羽刃！
          const fx = ox + (tx - ox) * p;
          const fy = oy + (ty - oy) * p;
          ctx.strokeStyle = st.color || '#ff6b6b';
          ctx.globalAlpha = 0.75 * (1 - p * 0.4);
          ctx.lineWidth = st.ult ? 4.5 : 3.0;
          ctx.beginPath();
          ctx.moveTo(ox + (tx - ox) * Math.max(0, p - 0.35), oy + (ty - oy) * Math.max(0, p - 0.35));
          ctx.lineTo(fx, fy);
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(fx, fy, st.ult ? 5.5 : 4.0, 0, Math.PI * 2);
          ctx.fill();
        } else if (st.kind === 'thunder_arc') {
          // 麒麟落雷：从麒麟神兽牌匾直连到目标怪物的折线金雷电弧！
          ctx.strokeStyle = st.color || '#ffeaa7';
          ctx.globalAlpha = (1 - p) * 0.95;
          ctx.lineWidth = st.ult ? 4.2 : 3.0;
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          const mx1 = ox + (tx - ox) * 0.35 + ( ((st.ox * 17) % 9) - 4 ) * 2;
          const my1 = oy + (ty - oy) * 0.35 - 10;
          const mx2 = ox + (tx - ox) * 0.70 - ( ((st.oy * 13) % 9) - 4 ) * 2;
          const my2 = oy + (ty - oy) * 0.70 + 7;
          ctx.lineTo(mx1, my1);
          ctx.lineTo(mx2, my2);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = st.ult ? 1.8 : 1.2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(tx, ty, (st.ult ? 9 : 6) * (1 - p * 0.5), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 252, 224, 0.85)';
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _drawBoardUnitTile(ctx, u, x, y, sz, sim, activeCard, state) {
      ctx.save();
      if (u.spawnTimer > 0) {
        const sProg = Math.max(0, Math.min(1, 1 - u.spawnTimer / 0.28));
        const sScale = 1 + Math.sin(sProg * Math.PI) * 0.17;
        ctx.translate(x + sz * 0.5, y + sz * 0.54);
        ctx.scale(sScale, sScale);
        ctx.translate(-(x + sz * 0.5), -(y + sz * 0.54));
      }

      if (u.type === 'beast_part') {
        const beasts = SHZ.CHAR_TO_BEASTS[u.char] || [];
        const hasGold = beasts.some((b) => b.rarity === 'gold');
        const phase = (u.sleepPhase || 0) + this.time * 2.4;
        const breath = 1 + Math.sin(phase) * 0.035;

        // 地面柔和投影（无方块底板，汉字本体直接立于草地/宝地上）
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(x + sz * 0.5, y + sz * 0.78, sz * 0.28, sz * 0.09, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(28, 44, 36, 0.15)';
        ctx.fill();

        // 轻微呼吸起伏的立体书法汉字本体
        ctx.translate(x + sz * 0.5, y + sz * 0.52);
        ctx.scale(breath, 2 - breath);
        ctx.font = 'bold ' + Math.floor(sz * 0.66) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 253, 246, 0.96)';
        ctx.lineWidth = 4.2;
        ctx.strokeText(u.char, 0, 0);
        ctx.fillStyle = hasGold ? '#a64b00' : '#5e237d';
        ctx.fillText(u.char, 0, 0);
        ctx.restore();

        // 未合体单字右上角飘浮睡眠小动画 z Z Z
        const zLetters = ['z', 'Z', 'Z'];
        for (let zi = 0; zi < 3; zi++) {
          const cyc = ((this.time * 0.65 + zi * 0.33 + (u.col * 0.17 + u.row * 0.23)) % 1);
          const zx = x + sz * 0.72 + cyc * 11 + Math.sin(cyc * Math.PI * 2) * 2.2;
          const zy = y + sz * 0.22 - cyc * 15;
          const zAlpha = cyc < 0.2 ? (cyc / 0.2) : (1 - (cyc - 0.2) / 0.8);
          ctx.save();
          ctx.globalAlpha = Math.max(0, zAlpha * 0.92);
          ctx.font = 'bold ' + Math.round(8 + cyc * 5) + 'px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.lineWidth = 2.8;
          ctx.strokeText(zLetters[zi], zx, zy);
          ctx.fillStyle = '#2980b9';
          ctx.fillText(zLetters[zi], zx, zy);
          ctx.restore();
        }
        if (this._actionHints && this._actionHints.boardUids.has(u.uid)) {
          this._drawBounceArrow(ctx, x + sz * 0.86, y + sz * 0.66, this._actionHints.emph, (u.uid || 0) * 0.7);
        }
        ctx.restore();
        return;
      }

      if (u.type === 'tool') {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(x + sz * 0.5, y + sz * 0.78, sz * 0.26, sz * 0.08, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(28, 44, 36, 0.14)';
        ctx.fill();
        ctx.restore();
        this._drawUnitIcon(ctx, 'chisel', x + sz * 0.5, y + sz * 0.52, sz * 0.40);
        ctx.restore();
        return;
      }

      const def = SHZ.BASE_UNITS[u.unitId];
      const isRangedTarget = state.targetingMode === 'self_ranged' && def.isRanged;

      if (isRangedTarget) {
        strokeRoundRect(
          ctx,
          x,
          y,
          sz,
          sz - 2,
          8,
          '#e67e22',
          2.4
        );
      }

      // 地面柔和投影（无方块底板，武器图标直接立于草地/宝地上）
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x + sz * 0.5, y + sz * 0.80, sz * 0.28, sz * 0.09, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(28, 44, 36, 0.16)';
      ctx.fill();
      ctx.restore();

      // Star pips at top
      const stars = Math.min(SHZ.MAX_STAR, u.star || 1);
      ctx.save();
      ctx.font = 'bold ' + Math.max(8, Math.floor(sz * 0.21)) + 'px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.strokeText('★'.repeat(stars), x + sz * 0.5, y + 1);
      ctx.fillStyle = stars >= 4 ? '#d35400' : '#c27c08';
      ctx.fillText('★'.repeat(stars), x + sz * 0.5, y + 1);
      ctx.restore();

      // 兵种专属图形图标（攻击时带后坐力/前冲微动效）
      ctx.save();
      const cx = x + sz * 0.5;
      const cy = y + sz * 0.55;
      ctx.translate(cx, cy);
      if (u.unitId === 'farm') {
        ctx.rotate(Math.sin(this.time * 2.5 + u.col * 0.9 + u.row * 0.5) * 0.055);
      }
      if (u.animTimer > 0) {
        const ang = u.aimAngle || 0;
        if (u.unitId === 'blade') {
          const spinProg = 1 - Math.min(1, u.animTimer / 0.28);
          ctx.rotate(spinProg * Math.PI * 2);
          const bScale = 1 + Math.sin(spinProg * Math.PI) * 0.12;
          ctx.scale(bScale, bScale);
        } else if (u.unitId === 'spear') {
          const ap = 1 - Math.min(1, u.animTimer / 0.28);
          const kick = ap < 0.22 ? (-2.2 * (ap / 0.22)) : (Math.sin(((ap - 0.22) / 0.78) * Math.PI) * 6.5);
          ctx.translate(Math.cos(ang) * kick, Math.sin(ang) * kick);
        } else if (u.unitId === 'bow') {
          const kick = -Math.sin(Math.min(1, u.animTimer / 0.28) * Math.PI) * 3.0;
          ctx.translate(Math.cos(ang) * kick, Math.sin(ang) * kick);
        } else if (u.unitId === 'stomp') {
          const hop = Math.sin((1 - Math.min(1, u.animTimer / 0.28)) * Math.PI) * 5.8;
          ctx.translate(0, -hop);
        } else {
          const hop = Math.sin((1 - Math.min(1, u.animTimer / 0.36)) * Math.PI) * 3.8;
          ctx.translate(0, -hop);
        }
      }
      this._drawUnitIcon(ctx, u.unitId, 0, 0, sz * 0.38);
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
      if (this._actionHints && this._actionHints.boardUids.has(u.uid)) {
        this._drawBounceArrow(ctx, x + sz * 0.86, y + sz * 0.62, this._actionHints.emph, (u.uid || 0) * 0.7);
      }
      ctx.restore();
    }

    _drawBeastPlaque(ctx, bUnit, x, y, w, h, sim, activeCard, state) {
      const def = SHZ.BEAST_MAP[bUnit.beastId];
      if (!def) return;
      const isGold = def.rarity === 'gold';

      ctx.save();
      if (bUnit.spawnTimer > 0) {
        const sProg = Math.max(0, Math.min(1, 1 - bUnit.spawnTimer / 0.34));
        const sScale = 1 + Math.sin(sProg * Math.PI) * 0.14;
        ctx.translate(x + w * 0.5, y + h * 0.5);
        ctx.scale(sScale, sScale);
        ctx.translate(-(x + w * 0.5), -(y + h * 0.5));
      }

      // Base plaque shadow
      fillRoundRect(ctx, x, y + 3, w, h - 1, 10, isGold ? '#c9933b' : '#9c72bd');

      // Rich gradient plaque body
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      if (isGold) {
        grad.addColorStop(0, '#fffdf5');
        grad.addColorStop(0.52, '#fdefc5');
        grad.addColorStop(1, '#f7dc97');
      } else {
        grad.addColorStop(0, '#fdfaff');
        grad.addColorStop(0.52, '#f4e6fc');
        grad.addColorStop(1, '#e7cef7');
      }
      fillRoundRect(ctx, x, y, w, h - 2, 10, grad);

      // 玉牌表面斜向温润流光
      ctx.save();
      roundRectPath(ctx, x, y, w, h - 2, 10);
      ctx.clip();
      const sheenCyc = ((this.time * 0.36 + bUnit.col * 0.19 + bUnit.row * 0.13) % 1.8);
      if (sheenCyc < 1.0) {
        const sx = x - h + (w + h * 2) * sheenCyc;
        ctx.beginPath();
        ctx.moveTo(sx, y);
        ctx.lineTo(sx + 16, y);
        ctx.lineTo(sx + 16 - h * 0.65, y + h);
        ctx.lineTo(sx - h * 0.65, y + h);
        ctx.closePath();
        ctx.fillStyle = isGold ? 'rgba(255, 255, 255, 0.42)' : 'rgba(255, 255, 255, 0.38)';
        ctx.fill();
      }
      ctx.restore();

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
        canInfuse ? '#27ae60' : (isRangedTarget ? '#00a8a3' : (isGold ? '#da8c15' : '#8e44ad')),
        canInfuse || isRangedTarget ? 2.6 : 1.8
      );

      // Inner ornamental frame + 四角鎏金回纹角花 + 中央暗纹阵印环
      strokeRoundRect(ctx, x + 3, y + 3, w - 6, h - 8, 7, isGold ? 'rgba(218,140,21,0.28)' : 'rgba(142,68,173,0.24)', 1);
      ctx.save();
      ctx.strokeStyle = isGold ? 'rgba(196, 122, 14, 0.42)' : 'rgba(125, 60, 152, 0.36)';
      ctx.lineWidth = 1.1;
      const cm = 5.5;
      const cl = 4.5;
      const byBot = y + h - 5 - cm;
      ctx.beginPath();
      ctx.moveTo(x + cm, y + cm + cl); ctx.lineTo(x + cm, y + cm); ctx.lineTo(x + cm + cl, y + cm);
      ctx.moveTo(x + w - cm - cl, y + cm); ctx.lineTo(x + w - cm, y + cm); ctx.lineTo(x + w - cm, y + cm + cl);
      ctx.moveTo(x + cm, byBot - cl); ctx.lineTo(x + cm, byBot); ctx.lineTo(x + cm + cl, byBot);
      ctx.moveTo(x + w - cm - cl, byBot); ctx.lineTo(x + w - cm, byBot); ctx.lineTo(x + w - cm, byBot - cl);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.52, h * 0.28, 0, Math.PI * 2);
      ctx.strokeStyle = isGold ? 'rgba(212, 142, 22, 0.10)' : 'rgba(142, 68, 173, 0.09)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();

      // Top Left Level badge + Top Right Skill pips
      ctx.fillStyle = isGold ? '#9c5206' : '#5e2882';
      ctx.font = 'bold ' + Math.max(9, Math.floor(h * 0.22)) + 'px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const isMaxLv = bUnit.level >= (SHZ.MAX_BEAST_LEVEL || 10);
      const weaponTag = bUnit.divineWeapon ? '·神铸' : '';
      ctx.fillText((isMaxLv ? 'Lv.10满' : ('Lv.' + bUnit.level)) + weaponTag, x + 6, y + 4);

      const skillEvery = Math.max(2, def.skillEvery - (bUnit.divineWeapon ? 1 : 0));
      const pips = '●'.repeat(Math.min(skillEvery, bUnit.atkCount)) + '○'.repeat(Math.max(0, skillEvery - bUnit.atkCount));
      const skillReadySoon = bUnit.atkCount >= skillEvery - 1;
      ctx.textAlign = 'right';
      ctx.fillStyle = skillReadySoon
        ? (Math.sin(this.time * 9) > 0 ? '#e67e22' : (isGold ? '#b85004' : '#8e44ad'))
        : (isGold ? '#c96f12' : '#7d3c98');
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
      ctx.font = 'bold ' + Math.floor(h * 0.50) + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 254, 248, 0.88)';
      ctx.lineWidth = 2.4;
      ctx.strokeText(def.chars[0], x + w * 0.31, midY);
      ctx.strokeText(def.chars[1], x + w * 0.69, midY);
      ctx.fillStyle = isGold ? '#7d3c04' : '#4a1c6b';
      ctx.fillText(def.chars[0], x + w * 0.31, midY);
      ctx.fillText(def.chars[1], x + w * 0.69, midY);
      ctx.restore();

      // XP bar along bottom（圆润胶囊进度槽）
      const xpRatio = Math.max(0, Math.min(1, bUnit.xp / Math.max(1, bUnit.xpNeed)));
      const barX = x + 8;
      const barY = y + h - 7;
      const barW = w - 16;
      fillRoundRect(ctx, barX, barY, barW, 3.2, 1.6, isGold ? 'rgba(180, 120, 20, 0.20)' : 'rgba(125, 60, 152, 0.18)');
      if (xpRatio > 0) {
        fillRoundRect(ctx, barX, barY, Math.max(3, barW * xpRatio), 3.2, 1.6, isGold ? '#e08e14' : '#8e44ad');
      }

      // 双兽争锋 badge
      if (sim.modifier.id === 'shuangshou_zhengfeng' && sim.opponentBeastIds.has(bUnit.beastId)) {
        fillRoundRect(ctx, x + w * 0.5 - 16, y + 3, 32, 12, 4, '#c0392b');
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 8.5px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('争锋!', x + w * 0.5, y + 9);
      }

      if (bUnit.freezeTimer > 0) {
        fillRoundRect(ctx, x, y, w, h - 2, 10, 'rgba(129, 236, 236, 0.52)');
        ctx.fillStyle = '#0652dd';
        ctx.font = 'bold 11px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('❄ 冰冻 ' + bUnit.freezeTimer.toFixed(1) + 's', x + w * 0.5, y + h * 0.5);
      }
      if (this._actionHints && this._actionHints.boardUids.has(bUnit.uid)) {
        this._drawBounceArrow(ctx, x + w - 6, y + h * 0.58, this._actionHints.emph, (bUnit.uid || 0) * 0.7);
      }
      ctx.restore();
    }

    _drawEnemy(ctx, g, sim, e) {
      const cs = g.cell;
      const pos = sim.getEnemyPos(e);
      const baseX = g.x + (pos.x + 0.5) * cs;
      const baseY = g.y + (pos.y + 0.5) * cs;
      const rad = e.isBoss ? cs * 0.44 : (e.isElite ? cs * 0.36 : cs * 0.31);
      const fontPx = Math.floor(cs * (e.isBoss ? 0.78 : (e.isElite ? 0.65 : 0.58)));
      const hitRatio = e.hitTimer > 0 ? Math.min(1, e.hitTimer / 0.13) : 0;
      const stridePhase = this.time * 8.5 + (e.uid || 0) * 1.7;
      const hop = e.stunTimer > 0 ? 0 : Math.abs(Math.sin(stridePhase)) * 2.2;
      const sway = e.stunTimer > 0 ? 0 : Math.sin(stridePhase) * 0.046;
      const kbX = hitRatio > 0 ? Math.cos(e.hitAngle || 0) * 2.6 * hitRatio : 0;
      const kbY = hitRatio > 0 ? Math.sin(e.hitAngle || 0) * 2.6 * hitRatio : 0;
      const ex = baseX + kbX;
      const ey = baseY + kbY - hop;

      ctx.save();
      // Boss 脚下鎏金气场底晕（不画实心球框，仅脚下薄阵晕衬托压迫感）
      if (e.isBoss) {
        ctx.beginPath();
        ctx.ellipse(baseX + kbX * 0.5, baseY + rad * 0.68, rad * 1.02, rad * 0.36, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(226, 148, 22, 0.22)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(212, 136, 6, 0.48)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // 地面墨韵椭圆投影
      ctx.beginPath();
      ctx.ellipse(baseX + kbX * 0.5, baseY + rad * 0.72, rad * (0.76 - hop * 0.04), rad * 0.24, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(22, 30, 26, 0.23)';
      ctx.fill();

      // 护盾状态：旋转青玉护体双月弧
      if (e.shieldTimer > 0) {
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(this.time * 3.2);
        ctx.strokeStyle = 'rgba(52, 152, 219, 0.82)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(0, 0, rad * 0.98, 0.25, 2.55);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, rad * 0.98, Math.PI + 0.25, Math.PI + 2.55);
        ctx.stroke();
        ctx.restore();
      }

      // Boss 额顶金角王冠纹饰
      if (e.isBoss) {
        ctx.save();
        ctx.translate(ex, ey - fontPx * 0.48 - 1);
        ctx.fillStyle = '#ffd700';
        ctx.strokeStyle = '#9c5206';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-7, 2);
        ctx.lineTo(-9, -6);
        ctx.lineTo(-3, -2);
        ctx.lineTo(0, -8);
        ctx.lineTo(3, -2);
        ctx.lineTo(9, -6);
        ctx.lineTo(7, 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 纯汉字雕刻本体（去除外圈圆饼，靠立体金边/宣白描边、浓墨朱漆字骨与步态跳跃呈现质感）
      ctx.save();
      ctx.translate(ex, ey);
      if (sway !== 0) ctx.rotate(sway);
      if (hitRatio > 0) {
        ctx.scale(1 + hitRatio * 0.13, 1 - hitRatio * 0.10);
      }
      ctx.font = 'bold ' + fontPx + 'px ' + FONT_SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (e.isBoss) {
        ctx.strokeStyle = '#ffd700';
        ctx.lineWidth = 4.6;
        ctx.strokeText(e.char, 0, 1);
        ctx.strokeStyle = '#fffdf7';
        ctx.lineWidth = 2.1;
        ctx.strokeText(e.char, 0, 1);
        ctx.fillStyle = e.stunTimer > 0 ? '#1b6ca8' : (e.color || '#8e1e16');
        ctx.fillText(e.char, 0, 1);
      } else {
        const rimColor = e.burnTimer > 0
          ? 'rgba(255, 138, 76, 0.95)'
          : (e.vulnTimer > 0 ? 'rgba(246, 185, 59, 0.95)' : 'rgba(255, 253, 246, 0.97)');
        ctx.strokeStyle = rimColor;
        ctx.lineWidth = e.isElite ? 4.2 : 3.6;
        ctx.strokeText(e.char, 0, 1);
        ctx.fillStyle = 'rgba(14, 20, 18, 0.20)';
        ctx.fillText(e.char, 0, 2.2);
        ctx.fillStyle = e.stunTimer > 0 ? '#1b6ca8' : (e.isElite ? '#641e16' : '#1b2320');
        ctx.fillText(e.char, 0, 1);
      }

      if (hitRatio > 0) {
        ctx.fillStyle = 'rgba(255, 249, 224, ' + (hitRatio * 0.78).toFixed(2) + ')';
        ctx.fillText(e.char, 0, 1);
      }
      ctx.restore();

      // Overhead HP bar（圆润胶囊血槽 + 受击白金残影血条 lagHp）
      const bw = rad * 2.02;
      const bh = e.isBoss ? 5.2 : 3.8;
      const bx = ex - bw * 0.5;
      const by = ey - fontPx * 0.50 - bh - (e.isBoss ? 10 : 3);
      const br = bh * 0.5;
      fillRoundRect(ctx, bx, by, bw, bh, br, 'rgba(20, 26, 24, 0.72)');
      const hr = Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp)));
      const lagVal = typeof e.lagHp === 'number' ? e.lagHp : e.hp;
      const lagHr = Math.max(hr, Math.min(1, lagVal / Math.max(1, e.maxHp)));
      if (lagHr > hr + 0.005) {
        fillRoundRect(ctx, bx, by, Math.max(bh, bw * lagHr), bh, br, '#fff4c2');
      }
      if (hr > 0) {
        fillRoundRect(ctx, bx, by, Math.max(bh * 0.85, bw * hr), bh, br, e.isBoss ? '#f1c40f' : '#eb4538');
      }
      ctx.restore();
    }

    _drawBenchAndDock(ctx, state) {
      const bb = this.layout.benchBar;
      const ab = this.layout.actionBar;
      const sim = state.selfSim;

      // 抽卡区：5 个卡槽 + 右侧卖掉换钱区
      const gap = 6;
      const recycleW = Math.max(54, Math.floor(bb.w * 0.17));
      const slotsAreaW = bb.w - recycleW - gap;
      const slotW = Math.floor((slotsAreaW - gap * 4) / 5);
      const slotH = bb.h;
      const holdingBoardUnit = Boolean(
        (state.drag && state.drag.moved && state.drag.source === 'board') ||
        (state.selected && state.selected.source === 'board')
      );

      this.hitZones.bench = [];
      for (let i = 0; i < 5; i++) {
        const sx = bb.x + i * (slotW + gap);
        const sy = bb.y;
        const rect = { x: sx, y: sy, w: slotW, h: slotH };
        this.hitZones.bench.push(rect);

        if (holdingBoardUnit) {
          fillRoundRect(ctx, sx, sy, slotW, slotH, 9, 'rgba(46, 204, 113, 0.16)');
        } else {
          const trayGrad = ctx.createLinearGradient(sx, sy, sx, sy + slotH);
          trayGrad.addColorStop(0, 'rgba(242, 237, 226, 0.90)');
          trayGrad.addColorStop(0.32, 'rgba(252, 250, 245, 0.92)');
          trayGrad.addColorStop(1, 'rgba(255, 255, 255, 0.96)');
          fillRoundRect(ctx, sx, sy, slotW, slotH, 9, trayGrad);
          ctx.save();
          ctx.strokeStyle = 'rgba(168, 152, 120, 0.22)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx + 7, sy + 1.5);
          ctx.lineTo(sx + slotW - 7, sy + 1.5);
          ctx.stroke();
          ctx.restore();
        }
        strokeRoundRect(
          ctx,
          sx,
          sy,
          slotW,
          slotH,
          9,
          holdingBoardUnit ? '#27ae60' : 'rgba(192, 174, 140, 0.62)',
          holdingBoardUnit ? 1.5 : 1
        );

        const card = sim.bench[i];
        if (!card) {
          ctx.fillStyle = holdingBoardUnit ? '#1e8449' : '#a3ada8';
          ctx.font = '10px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(holdingBoardUnit ? '放回此槽' : '空槽', sx + slotW * 0.5, sy + slotH * 0.5);
          continue;
        }

        const isSelected = state.selected && state.selected.source === 'bench' && state.selected.index === i;
        const isDragged = state.drag && state.drag.source === 'bench' && state.drag.moved && state.drag.index === i;
        ctx.save();
        if (isDragged) ctx.globalAlpha = 0.32;
        const liftY = isSelected ? -5 : 0;
        this._drawBenchMahjongCard(ctx, card, sx + 2, sy + 2 + liftY, slotW - 4, slotH - 4, isSelected, state.setup.roster, sim);
        ctx.restore();
        if (!isDragged && this._actionHints && this._actionHints.benchSlots.has(i)) {
          this._drawBounceArrow(ctx, sx + slotW - 7, sy + liftY + slotH * 0.62, this._actionHints.emph, i * 0.9 + 0.3);
        }
      }

      // 卖掉换钱区
      const rx = bb.x + bb.w - recycleW;
      const ry = bb.y;
      const rRect = { x: rx, y: ry, w: recycleW, h: slotH };
      this.hitZones.recycle = rRect;
      const holdingSomething = Boolean((state.drag && state.drag.moved) || state.selected);
      const recGrad = ctx.createLinearGradient(rx, ry, rx, ry + slotH);
      recGrad.addColorStop(0, holdingSomething ? '#fff5e2' : 'rgba(244, 239, 228, 0.90)');
      recGrad.addColorStop(1, holdingSomething ? '#ffe6be' : 'rgba(255, 255, 255, 0.95)');
      fillRoundRect(ctx, rx, ry, recycleW, slotH, 9, recGrad);
      strokeRoundRect(ctx, rx, ry, recycleW, slotH, 9, holdingSomething ? '#e67e22' : 'rgba(192, 174, 140, 0.62)', holdingSomething ? 2 : 1);
      ctx.fillStyle = holdingSomething ? '#c05608' : '#4a5651';
      ctx.font = 'bold 12px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💰卖掉', rx + recycleW * 0.5, ry + slotH * 0.38);
      ctx.fillStyle = '#838f8a';
      ctx.font = '10px ' + FONT_UI;
      ctx.fillText('拖入换钱', rx + recycleW * 0.5, ry + slotH * 0.72);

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
      if (ready && !targetingActive) {
        fillRoundRect(ctx, actRect.x, actRect.y + 2, actRect.w, actRect.h - 1, 10, '#5e237a');
      }
      fillRoundRect(
        ctx,
        actRect.x,
        actRect.y,
        actRect.w,
        ready && !targetingActive ? actRect.h - 1.5 : actRect.h,
        10,
        targetingActive ? '#e0f7f6' : (ready ? '#8e44ad' : 'rgba(255,255,255,0.86)')
      );
      if (!ready && sim.talismanMaxCd > 0) {
        const prog = 1 - sim.talismanCd / sim.talismanMaxCd;
        fillRoundRect(ctx, actRect.x, actRect.y, actRect.w * prog, actRect.h, 10, 'rgba(155, 89, 182, 0.16)');
      }
      if (ready && !targetingActive) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(actRect.x + 10, actRect.y + 2);
        ctx.lineTo(actRect.x + actRect.w - 10, actRect.y + 2);
        ctx.stroke();
        ctx.restore();
      }
      strokeRoundRect(
        ctx,
        actRect.x,
        actRect.y,
        actRect.w,
        ready && !targetingActive ? actRect.h - 1.5 : actRect.h,
        10,
        targetingActive ? '#00a8a3' : (ready ? '#732d91' : 'rgba(196,180,148,0.55)'),
        ready ? 1.5 : 1
      );
      ctx.fillStyle = targetingActive ? '#006b68' : (ready ? '#ffffff' : '#58645f');
      ctx.font = 'bold 12.5px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.fillText('⚡ ' + (tal ? tal.name : '主动技能'), actRect.x + actRect.w * 0.5, actRect.y + actRect.h * 0.37, actRect.w - 10);
      ctx.fillStyle = targetingActive ? '#008783' : (ready ? '#f7e6ff' : '#85918c');
      ctx.font = '10.5px ' + FONT_UI;
      ctx.fillText(
        targetingActive ? '再点自动释放' : (ready ? '点击释放技能' : ('冷却 ' + sim.talismanCd.toFixed(1) + 's')),
        actRect.x + actRect.w * 0.5,
        actRect.y + actRect.h * 0.72
      );

      // Passive Talisman Badge
      const pas = sim.passiveTalisman;
      fillRoundRect(ctx, pasRect.x, pasRect.y, pasRect.w, pasRect.h, 10, '#e8f5ee');
      strokeRoundRect(ctx, pasRect.x, pasRect.y, pasRect.w, pasRect.h, 10, '#b7decb', 1);
      ctx.fillStyle = '#1b684e';
      ctx.font = 'bold 11px ' + FONT_UI;
      ctx.fillText(pas ? pas.name : '被动', pasRect.x + pasRect.w * 0.5, pasRect.y + pasRect.h * 0.38, pasRect.w - 8);
      ctx.fillStyle = '#3a876c';
      ctx.font = '9.5px ' + FONT_UI;
      ctx.fillText('被动加成ⓘ', pasRect.x + pasRect.w * 0.5, pasRect.y + pasRect.h * 0.72);

      // 抽卡按钮
      const emptySlots = sim.bench.filter((x) => !x).length;
      const fullCost = sim.getSummonCost();
      const actualCost = sim.getActualSummonCost ? sim.getActualSummonCost(emptySlots) : fullCost;
      const isFullReroll = emptySlots === 0;
      const canSummon = sim.spirit >= actualCost;

      const sumGrad = ctx.createLinearGradient(sumRect.x, sumRect.y, sumRect.x, sumRect.y + sumRect.h);
      if (canSummon) {
        fillRoundRect(ctx, sumRect.x, sumRect.y + 2, sumRect.w, sumRect.h - 1, 10, '#9c480c');
        sumGrad.addColorStop(0, isFullReroll ? '#df8b24' : '#ea9d2d');
        sumGrad.addColorStop(1, isFullReroll ? '#c46018' : '#d46f20');
      } else {
        sumGrad.addColorStop(0, '#e7ece9');
        sumGrad.addColorStop(1, '#dce3df');
      }
      const sumDrawH = canSummon ? sumRect.h - 1.5 : sumRect.h;
      fillRoundRect(ctx, sumRect.x, sumRect.y, sumRect.w, sumDrawH, 10, sumGrad);
      if (canSummon) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 250, 224, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sumRect.x + 10, sumRect.y + 2);
        ctx.lineTo(sumRect.x + sumRect.w - 10, sumRect.y + 2);
        ctx.stroke();
        ctx.restore();
      }
      strokeRoundRect(ctx, sumRect.x, sumRect.y, sumRect.w, sumDrawH, 10, canSummon ? '#c96516' : '#c6d0cb', canSummon ? 1.4 : 1);

      ctx.fillStyle = canSummon ? '#ffffff' : '#6c7873';
      ctx.font = 'bold 13.5px ' + FONT_UI;
      ctx.fillText(isFullReroll ? '🔄 换一批' : '🎲 抽卡', sumRect.x + sumRect.w * 0.5, sumRect.y + sumRect.h * 0.37);
      ctx.fillStyle = canSummon ? '#fff6d6' : '#85918c';
      ctx.font = '600 10.5px ' + FONT_UI;
      const subText = isFullReroll ? ('花 ' + actualCost + ' 金 · 换5张') : ('花 ' + actualCost + ' 金币 · 补 ' + emptySlots + ' 张');
      ctx.fillText(subText, sumRect.x + sumRect.w * 0.5, sumRect.y + sumRect.h * 0.73, sumRect.w - 8);
    }

    _drawBenchMahjongCard(ctx, card, x, y, w, h, isSelected, roster, sim) {
      ctx.save();
      if (card.popTimer > 0) {
        const pProg = Math.max(0, Math.min(1, 1 - card.popTimer / 0.22));
        const pScale = 0.80 + Math.sin(pProg * Math.PI * 0.72) * 0.26;
        ctx.translate(x + w * 0.5, y + h * 0.5);
        ctx.scale(pScale, pScale);
        ctx.translate(-(x + w * 0.5), -(y + h * 0.5));
      }

      if (isSelected) {
        strokeRoundRect(ctx, x, y, w, h, 8, '#00a8a3', 2.2);
      }

      if (card.kind === 'beast_whole') {
        const bDef = SHZ.BEAST_MAP[card.beastId];
        const isGold = !bDef || bDef.rarity === 'gold';
        ctx.save();
        ctx.font = 'bold ' + Math.floor(Math.min(w * 0.46, h * 0.42)) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(255, 253, 246, 0.95)';
        ctx.lineWidth = 3.2;
        const nm = bDef ? bDef.name : (card.char || '神兽');
        ctx.strokeText(nm, x + w * 0.5, y + h * 0.44, w - 4);
        ctx.fillStyle = isGold ? '#8f4304' : '#521e75';
        ctx.fillText(nm, x + w * 0.5, y + h * 0.44, w - 4);
        ctx.fillStyle = isGold ? '#a65a08' : '#6e348c';
        ctx.font = 'bold 9.5px ' + FONT_UI;
        ctx.fillText('Lv.' + (card.level || 1), x + w * 0.5, y + h * 0.78, w - 4);
        ctx.restore();
        ctx.restore();
        return;
      }

      if (card.kind === 'beast_part') {
        const matchBeasts = (roster || SHZ.BEASTS).filter((b) => b.chars.includes(card.char));
        const bRef = matchBeasts[0] || (SHZ.CHAR_TO_BEASTS[card.char] && SHZ.CHAR_TO_BEASTS[card.char][0]);
        const isGold = bRef && bRef.rarity === 'gold';

        ctx.save();
        ctx.shadowColor = 'rgba(36, 44, 40, 0.14)';
        ctx.shadowBlur = 5;
        ctx.shadowOffsetY = 2;
        ctx.font = 'bold ' + Math.floor(Math.min(w, h) * 0.62) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 253, 246, 0.96)';
        ctx.lineWidth = 4;
        ctx.strokeText(card.char, x + w * 0.5, y + h * 0.50);
        ctx.fillStyle = isGold ? '#a64b00' : '#5e237d';
        ctx.fillText(card.char, x + w * 0.5, y + h * 0.50);
        ctx.restore();
        ctx.restore();
        return;
      }

      if (card.kind === 'tool') {
        this._drawUnitIcon(ctx, 'chisel', x + w * 0.5, y + h * 0.50, Math.min(w, h) * 0.36);
        ctx.restore();
        return;
      }

      const star = card.star || 1;
      if (star > 1) {
        ctx.fillStyle = '#d35400';
        ctx.font = 'bold 9px ' + FONT_UI;
        ctx.textAlign = 'right';
        ctx.fillText('★' + star, x + w - 4, y + 9);
      }

      this._drawUnitIcon(ctx, card.unitId, x + w * 0.5, y + h * 0.50, Math.min(w, h) * 0.35);
      ctx.restore();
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
          strokeRoundRect(ctx, sx, sy, sw, cs - 2, 9, '#00a8a3', 2.2);
        }
      }

      // Floating drag ghost + hover range preview!
      if (state.drag && state.drag.moved) {
        const d = state.drag;
        const gx = d.x;
        const gy = d.y - 22; // Thumb offset so finger never hides target cell!

        let previewRange = 0;
        let labelChar = '?';
        let ghostIconId = null;
        let ghostStar = 1;
        let ghostGold = false;
        let beastChars = null;
        let isBeastWide = false;
        let heldCard = null;

        if (d.source === 'bench') {
          const card = sim.bench[d.index];
          if (card) {
            heldCard = card;
            labelChar = card.char;
            if (card.kind === 'base' && SHZ.BASE_UNITS[card.unitId]) {
              ghostIconId = card.unitId;
              ghostStar = card.star || 1;
              previewRange = SHZ.BASE_UNITS[card.unitId].range || 0;
            } else if (card.kind === 'tool') {
              ghostIconId = 'chisel';
            } else if (card.kind === 'beast_whole' && SHZ.BEAST_MAP[card.beastId]) {
              isBeastWide = true;
              const bDef = SHZ.BEAST_MAP[card.beastId];
              labelChar = bDef.name;
              beastChars = bDef.chars;
              ghostGold = bDef.rarity === 'gold';
              previewRange = bDef.range || 0;
            } else if (card.kind === 'beast_part') {
              const beasts = SHZ.CHAR_TO_BEASTS[card.char] || [];
              ghostGold = beasts.some((b) => b.rarity === 'gold');
            }
          }
        } else if (d.source === 'board') {
          const cell = sim.cells[d.row] && sim.cells[d.row][d.col];
          const master = sim._resolveMasterUnit(cell);
          if (master) {
            heldCard = master;
            previewRange = sim.getUnitEffectiveRange(master);
            if (master.type === 'beast') {
              isBeastWide = true;
              const bDef = SHZ.BEAST_MAP[master.beastId];
              labelChar = bDef.name;
              beastChars = bDef.chars;
              ghostGold = bDef.rarity === 'gold';
            } else if (master.type === 'base') {
              ghostIconId = master.unitId;
              ghostStar = master.star || 1;
            } else if (master.type === 'tool') {
              ghostIconId = 'chisel';
            } else {
              labelChar = master.char;
              const beasts = SHZ.CHAR_TO_BEASTS[master.char] || [];
              ghostGold = beasts.some((b) => b.rarity === 'gold');
            }
          }
        }

        const snapTarget = this.findSmartDropTarget(d.x, d.y, sim, heldCard, d);
        if (snapTarget && snapTarget.kind === 'self_cell') {
          let drawCol = snapTarget.col;
          if (isBeastWide && drawCol >= SHZ.GRID_COLS - 1) drawCol = SHZ.GRID_COLS - 2;
          const hx = g.x + drawCol * cs;
          const hy = g.y + snapTarget.row * cs;
          const hw = isBeastWide ? cs * 2 : cs;
          fillRoundRect(ctx, hx + 1, hy + 1, hw - 2, cs - 2, 8, 'rgba(230, 126, 34, 0.14)');
          strokeRoundRect(ctx, hx + 1, hy + 1, hw - 2, cs - 2, 8, '#e67e22', 2.2);

          if (previewRange > 0) {
            const rcx = hx + hw * 0.5;
            const rcy = hy + cs * 0.5;
            ctx.save();
            ctx.beginPath();
            ctx.arc(rcx, rcy, previewRange * cs, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(46, 168, 120, 0.10)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(30, 132, 73, 0.72)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.restore();
          }
        } else if (snapTarget && snapTarget.kind === 'bench' && this.hitZones.bench[snapTarget.index]) {
          const br = this.hitZones.bench[snapTarget.index];
          fillRoundRect(ctx, br.x, br.y, br.w, br.h, 9, 'rgba(0, 168, 163, 0.16)');
          strokeRoundRect(ctx, br.x, br.y, br.w, br.h, 9, '#00a8a3', 2.2);
        } else if (snapTarget && snapTarget.kind === 'recycle' && this.hitZones.recycle) {
          const rr = this.hitZones.recycle;
          strokeRoundRect(ctx, rr.x, rr.y, rr.w, rr.h, 9, '#e67e22', 2.4);
        }

        // 纯本体悬浮拖拽（无方块底板：只拖动铲子、武器图标或汉字本体）
        ctx.save();
        ctx.shadowColor = 'rgba(22, 32, 28, 0.34)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 6;
        if (ghostIconId) {
          this._drawUnitIcon(ctx, ghostIconId, gx, gy, cs * 0.44);
          if (ghostStar > 1) {
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.font = 'bold ' + Math.max(9, Math.floor(cs * 0.22)) + 'px ' + FONT_UI;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.strokeStyle = 'rgba(255, 253, 248, 0.95)';
            ctx.lineWidth = 2.6;
            ctx.strokeText('★'.repeat(Math.min(SHZ.MAX_STAR, ghostStar)), gx, gy - cs * 0.38);
            ctx.fillStyle = '#d35400';
            ctx.fillText('★'.repeat(Math.min(SHZ.MAX_STAR, ghostStar)), gx, gy - cs * 0.38);
          }
        } else if (isBeastWide && beastChars) {
          ctx.font = 'bold ' + Math.floor(cs * 0.62) + 'px ' + FONT_SERIF;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(255, 253, 248, 0.98)';
          ctx.lineWidth = 5;
          ctx.strokeText(beastChars[0], gx - cs * 0.42, gy);
          ctx.strokeText(beastChars[1], gx + cs * 0.42, gy);
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
          ctx.fillStyle = ghostGold ? '#8f4304' : '#521e75';
          ctx.fillText(beastChars[0], gx - cs * 0.42, gy);
          ctx.fillText(beastChars[1], gx + cs * 0.42, gy);
        } else {
          ctx.font = 'bold ' + Math.floor(cs * 0.72) + 'px ' + FONT_SERIF;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(255, 253, 248, 0.98)';
          ctx.lineWidth = 5.2;
          ctx.strokeText(labelChar, gx, gy);
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
          ctx.fillStyle = ghostGold ? '#a64b00' : '#5e237d';
          ctx.fillText(labelChar, gx, gy);
        }
        ctx.restore();
      }
    }

    _drawFloatingToastAndEmotes(ctx, state) {
      const { W } = this.layout;
      if (state.oppEmote && state.oppEmote.ttl > 0) {
        const og = this.layout.oppGrid;
        fillRoundRect(ctx, og.x + 12, og.y + 8, 132, 28, 14, 'rgba(255, 255, 255, 0.94)');
        strokeRoundRect(ctx, og.x + 12, og.y + 8, 132, 28, 14, 'rgba(196, 180, 148, 0.65)', 1);
        ctx.fillStyle = '#2d3436';
        ctx.font = 'bold 12px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(state.oppEmote.text, og.x + 78, og.y + 22);
      }
      if (state.selfEmote && state.selfEmote.ttl > 0) {
        const sg = this.layout.selfGrid;
        fillRoundRect(ctx, sg.x + sg.w - 144, sg.y + 8, 132, 28, 14, 'rgba(255, 255, 255, 0.94)');
        strokeRoundRect(ctx, sg.x + sg.w - 144, sg.y + 8, 132, 28, 14, 'rgba(196, 180, 148, 0.65)', 1);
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
        fillRoundRect(ctx, tx, ty, tw, 28, 14, 'rgba(255, 253, 248, 0.96)');
        strokeRoundRect(ctx, tx, ty, tw, 28, 14, '#e09119', 1.3);
        ctx.fillStyle = '#8a4806';
        ctx.font = '600 12px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(state.toast.text, W * 0.5, ty + 14, tw - 16);
      }
    }

    _wrapText(ctx, text, maxW) {
      if (!text) return [];
      const out = [];
      let cur = '';
      for (const ch of String(text)) {
        const next = cur + ch;
        if (cur && ctx.measureText(next).width > maxW) {
          out.push(cur);
          cur = ch;
        } else {
          cur = next;
        }
      }
      if (cur) out.push(cur);
      return out;
    }

    // 鼠标悬停 / 手机长按 / 点击地形弹出的清晰白话属性说明卡片
    _drawInspectTooltipCard(ctx, state) {
      const info = state && state.inspect;
      if (!info || (state.drag && state.drag.moved)) return;
      const { W, H } = this.layout;

      // 悬停或长按有射程的武器/神兽时，同步在棋盘上画出攻击范围虚线圆
      if (info.rangeCircle && !(state.selected && state.selected.source === 'board')) {
        const rc = info.rangeCircle;
        ctx.save();
        ctx.beginPath();
        ctx.arc(rc.cx, rc.cy, rc.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(46, 168, 120, 0.09)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(30, 132, 73, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      const ax = typeof info.anchorX === 'number' ? info.anchorX : W * 0.5;
      const ay = typeof info.anchorY === 'number' ? info.anchorY : H * 0.5;
      const selfTop = this.layout.selfGrid ? this.layout.selfGrid.y : H * 0.45;

      // 单行极简胶囊标签（未合成单字组合、宝地、铲子、小怪等）
      if (info.pillText) {
        ctx.font = 'bold 12px ' + FONT_UI;
        const pw = Math.min(W - 20, Math.max(104, Math.ceil(ctx.measureText(info.pillText).width) + 24));
        const ph = 30;
        const px = Math.max(10, Math.min(W - pw - 10, Math.round(ax - pw * 0.5)));
        let py = ay >= selfTop - 8
          ? Math.max(34, ay - ph - 20)
          : Math.min(H - ph - 10, ay + 20);
        py = Math.round(py);

        ctx.shadowColor = 'rgba(36, 44, 40, 0.18)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 4;
        fillRoundRect(ctx, px, py, pw, ph, 15, 'rgba(255, 253, 248, 0.98)');
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        strokeRoundRect(ctx, px, py, pw, ph, 15, info.badgeColor || '#7d3c98', 1.4);
        ctx.fillStyle = '#242e2a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(info.pillText, px + pw * 0.5, py + ph * 0.5, pw - 16);
        ctx.restore();
        return;
      }

      const padX = 11;
      const maxInnerW = Math.min(W - 24, 286) - padX * 2;

      ctx.font = 'bold 12.5px ' + FONT_UI;
      const titleW = Math.ceil(ctx.measureText(info.title || '').width);
      let badgeNeedW = 0;
      if (info.badge) {
        ctx.font = 'bold 10px ' + FONT_UI;
        badgeNeedW = Math.ceil(ctx.measureText(info.badge).width) + 20;
      }

      ctx.font = 'bold 11.5px ' + FONT_UI;
      const statLines = this._wrapText(ctx, info.stats || '', maxInnerW);
      let maxTextW = titleW + badgeNeedW;
      for (const sl of statLines) {
        maxTextW = Math.max(maxTextW, Math.ceil(ctx.measureText(sl).width));
      }

      ctx.font = '11.5px ' + FONT_UI;
      const bodyLines = [];
      for (const raw of (info.lines || [])) {
        const wrapped = this._wrapText(ctx, raw, maxInnerW);
        for (const wl of wrapped) {
          bodyLines.push(wl);
          maxTextW = Math.max(maxTextW, Math.ceil(ctx.measureText(wl).width));
        }
      }

      const cardW = Math.min(W - 20, Math.max(138, maxTextW + padX * 2 + 4));
      const innerW = cardW - padX * 2;
      const headerH = 21;
      const statsH = statLines.length * 16;
      const bodyH = bodyLines.length * 16;
      const cardH = 9 + headerH + (statsH ? statsH + 2 : 0) + bodyH + 8;

      const cardX = Math.max(10, Math.min(W - cardW - 10, Math.round(ax - cardW * 0.5)));
      let cardY = ay >= selfTop - 8
        ? Math.max(34, ay - cardH - 20)
        : Math.min(H - cardH - 10, ay + 20);
      cardY = Math.round(cardY);

      ctx.shadowColor = 'rgba(36, 44, 40, 0.18)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 5;
      fillRoundRect(ctx, cardX, cardY, cardW, cardH, 11, 'rgba(255, 253, 248, 0.98)');
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 11, info.badgeColor || '#c96f18', 1.4);

      // 标题 + 右上角定位标签
      let curY = cardY + 8;
      let badgeW = 0;
      if (info.badge) {
        ctx.font = 'bold 10px ' + FONT_UI;
        badgeW = Math.ceil(ctx.measureText(info.badge).width) + 12;
        const bx = cardX + cardW - padX - badgeW;
        fillRoundRect(ctx, bx, curY + 1, badgeW, 16, 8, '#f7f2e7');
        strokeRoundRect(ctx, bx, curY + 1, badgeW, 16, 8, info.badgeColor || '#c96f18', 1);
        ctx.fillStyle = info.badgeColor || '#c96f18';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(info.badge, bx + badgeW * 0.5, curY + 9);
      }

      ctx.fillStyle = '#222b28';
      ctx.font = 'bold 12.5px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(info.title || '', cardX + padX, curY + 9, innerW - badgeW - 4);
      curY += headerH;

      // 核心数值行
      if (statLines.length > 0) {
        ctx.fillStyle = '#9a5206';
        ctx.font = 'bold 11.5px ' + FONT_UI;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (let i = 0; i < statLines.length; i++) {
          ctx.fillText(statLines[i], cardX + padX, curY + i * 16);
        }
        curY += statsH + 2;
      }

      // 极简效果行
      ctx.fillStyle = '#3e4a45';
      ctx.font = '11.5px ' + FONT_UI;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let i = 0; i < bodyLines.length; i++) {
        ctx.fillText(bodyLines[i], cardX + padX, curY + i * 16);
      }
      ctx.restore();
    }

    // 非合成单位的专属形象图标（大刀、长枪、弓箭、兽爪、钱田、铲子）
    _drawUnitIcon(ctx, iconId, cx, cy, r) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (iconId === 'chisel') {
        // 铲子图标：右上方T字木柄 + 左下方银灰钢铲头
        ctx.strokeStyle = '#795548';
        ctx.lineWidth = Math.max(1.8, r * 0.22);
        ctx.beginPath();
        ctx.moveTo(r * 0.58, -r * 0.58);
        ctx.lineTo(-r * 0.14, r * 0.14);
        ctx.stroke();
        // T字握把
        ctx.strokeStyle = '#5d4037';
        ctx.lineWidth = Math.max(1.8, r * 0.22);
        ctx.beginPath();
        ctx.moveTo(r * 0.36, -r * 0.78);
        ctx.lineTo(r * 0.78, -r * 0.36);
        ctx.stroke();
        // 铁铲头
        ctx.beginPath();
        ctx.moveTo(-r * 0.02, r * 0.28);
        ctx.lineTo(-r * 0.28, r * 0.02);
        ctx.lineTo(-r * 0.78, r * 0.46);
        ctx.quadraticCurveTo(-r * 0.86, r * 0.86, -r * 0.46, r * 0.78);
        ctx.closePath();
        ctx.fillStyle = '#95afc0';
        ctx.fill();
        ctx.lineWidth = Math.max(1.2, r * 0.12);
        ctx.strokeStyle = '#2c3e50';
        ctx.stroke();
        // 铲刃寒铁亮边
        ctx.beginPath();
        ctx.moveTo(-r * 0.72, r * 0.44);
        ctx.quadraticCurveTo(-r * 0.76, r * 0.74, -r * 0.46, r * 0.70);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.lineWidth = Math.max(1.0, r * 0.09);
        ctx.stroke();
        ctx.restore();
        return;
      }

      if (iconId === 'blade') {
        // 大刀图标：纯本体弯月宽刃 + 金色护手 + 红绳刀柄
        ctx.beginPath();
        ctx.moveTo(-r * 0.18, r * 0.22);
        ctx.quadraticCurveTo(-r * 0.25, -r * 0.55, r * 0.76, -r * 0.78);
        ctx.quadraticCurveTo(r * 0.62, r * 0.08, r * 0.12, r * 0.32);
        ctx.closePath();
        ctx.fillStyle = '#eef6fb';
        ctx.fill();
        ctx.lineWidth = Math.max(1.4, r * 0.14);
        ctx.strokeStyle = '#922b21';
        ctx.stroke();
        // 刀脊寒光棱线
        ctx.beginPath();
        ctx.moveTo(-r * 0.08, r * 0.12);
        ctx.quadraticCurveTo(-r * 0.12, -r * 0.38, r * 0.60, -r * 0.64);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.2, r * 0.11);
        ctx.stroke();
        // 金色护手
        ctx.strokeStyle = '#f39c12';
        ctx.lineWidth = Math.max(2, r * 0.22);
        ctx.beginPath();
        ctx.moveTo(-r * 0.38, r * 0.04);
        ctx.lineTo(r * 0.16, r * 0.46);
        ctx.stroke();
        // 红木刀柄
        ctx.strokeStyle = '#c0392b';
        ctx.lineWidth = Math.max(2, r * 0.22);
        ctx.beginPath();
        ctx.moveTo(-r * 0.18, r * 0.28);
        ctx.lineTo(-r * 0.66, r * 0.74);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-r * 0.68, r * 0.76, Math.max(1.8, r * 0.13), 0, Math.PI * 2);
        ctx.fillStyle = '#f1c40f';
        ctx.fill();
        ctx.restore();
        return;
      }

      if (iconId === 'spear') {
        // 长枪图标：纯本体斜向枪杆 + 鲜红枪缨 + 锐利寒铁枪尖
        ctx.strokeStyle = '#5d4037';
        ctx.lineWidth = Math.max(2.0, r * 0.22);
        ctx.beginPath();
        ctx.moveTo(-r * 0.76, r * 0.76);
        ctx.lineTo(r * 0.24, -r * 0.24);
        ctx.stroke();
        // 红缨
        ctx.beginPath();
        ctx.arc(r * 0.14, -r * 0.14, r * 0.26, 0, Math.PI * 2);
        ctx.fillStyle = '#e74c3c';
        ctx.fill();
        // 棱形寒铁枪尖
        ctx.beginPath();
        ctx.moveTo(r * 0.84, -r * 0.84);
        ctx.lineTo(r * 0.38, -r * 0.12);
        ctx.lineTo(r * 0.14, -r * 0.14);
        ctx.lineTo(r * 0.12, -r * 0.38);
        ctx.closePath();
        ctx.fillStyle = '#5dade2';
        ctx.fill();
        ctx.lineWidth = Math.max(1.3, r * 0.13);
        ctx.strokeStyle = '#1b4f72';
        ctx.stroke();
        // 枪脊中线高光切面
        ctx.beginPath();
        ctx.moveTo(r * 0.80, -r * 0.80);
        ctx.lineTo(r * 0.18, -r * 0.18);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.lineWidth = Math.max(1.0, r * 0.09);
        ctx.stroke();
        ctx.restore();
        return;
      }

      if (iconId === 'bow') {
        // 弓箭图标：纯本体檀木金胎弯弓 + 银白弓弦 + 赤羽利箭（在绿草地上对比鲜明）
        ctx.strokeStyle = '#fffdf8';
        ctx.lineWidth = Math.max(1.3, r * 0.12);
        ctx.beginPath();
        ctx.moveTo(-r * 0.68, -r * 0.20);
        ctx.lineTo(r * 0.20, r * 0.68);
        ctx.stroke();
        // 檀木弯弓弧
        ctx.strokeStyle = '#8e420e';
        ctx.lineWidth = Math.max(2.4, r * 0.25);
        ctx.beginPath();
        ctx.arc(-r * 0.12, r * 0.12, r * 0.66, -Math.PI * 0.78, Math.PI * 0.28);
        ctx.stroke();
        // 搭弦羽箭
        ctx.strokeStyle = '#c0392b';
        ctx.lineWidth = Math.max(1.7, r * 0.17);
        ctx.beginPath();
        ctx.moveTo(-r * 0.42, r * 0.42);
        ctx.lineTo(r * 0.74, -r * 0.74);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(r * 0.82, -r * 0.82);
        ctx.lineTo(r * 0.42, -r * 0.70);
        ctx.lineTo(r * 0.70, -r * 0.42);
        ctx.closePath();
        ctx.fillStyle = '#e74c3c';
        ctx.fill();
        ctx.lineWidth = Math.max(1.0, r * 0.09);
        ctx.strokeStyle = '#7b241c';
        ctx.stroke();
        ctx.restore();
        return;
      }

      if (iconId === 'stomp') {
        // 兽爪图标：纯本体琥珀肉垫 + 四枚锋利弧爪
        ctx.beginPath();
        ctx.ellipse(0, r * 0.26, r * 0.44, r * 0.34, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#d35400';
        ctx.fill();
        ctx.lineWidth = Math.max(1.1, r * 0.10);
        ctx.strokeStyle = '#7e3106';
        ctx.stroke();
        // 四枚利爪趾
        const toes = [
          [-r * 0.52, -r * 0.16, -0.35],
          [-r * 0.18, -r * 0.46, -0.12],
          [r * 0.20, -r * 0.46, 0.12],
          [r * 0.52, -r * 0.16, 0.35]
        ];
        for (const [tx, ty, rot] of toes) {
          ctx.save();
          ctx.translate(tx, ty);
          ctx.rotate(rot);
          ctx.beginPath();
          ctx.moveTo(0, -r * 0.28);
          ctx.quadraticCurveTo(r * 0.16, 0, 0, r * 0.18);
          ctx.quadraticCurveTo(-r * 0.16, 0, 0, -r * 0.28);
          ctx.fillStyle = '#e67e22';
          ctx.fill();
          ctx.lineWidth = Math.max(0.9, r * 0.08);
          ctx.strokeStyle = '#7e5109';
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
        return;
      }

      // 默认 farm（钱田）：方孔铜钱 + 翠绿嫩芽
      ctx.beginPath();
      ctx.arc(0, r * 0.12, r * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = '#f1c40f';
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, r * 0.13);
      ctx.strokeStyle = '#b7950b';
      ctx.stroke();
      // 铜钱方孔
      const sq = r * 0.22;
      ctx.fillStyle = '#7e5109';
      ctx.fillRect(-sq, r * 0.12 - sq, sq * 2, sq * 2);
        ctx.strokeStyle = '#fff5bd';
        ctx.lineWidth = Math.max(0.9, r * 0.08);
        ctx.strokeRect(-sq, r * 0.12 - sq, sq * 2, sq * 2);
      // 顶部双叶金苗
      ctx.strokeStyle = '#1e8449';
      ctx.lineWidth = Math.max(1.4, r * 0.15);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.46);
      ctx.lineTo(0, -r * 0.82);
      ctx.stroke();
      ctx.fillStyle = '#2ecc71';
      ctx.beginPath();
      ctx.ellipse(-r * 0.24, -r * 0.72, r * 0.24, r * 0.13, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(r * 0.24, -r * 0.72, r * 0.24, r * 0.13, 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _drawMiniTile(ctx, x, y, w, h, ch, color, stars, isBeastPart, isFrozen, unitId) {
      if (!isBeastPart && unitId) {
        this._drawUnitIcon(ctx, unitId, x + w * 0.5, y + h * 0.53, Math.min(w, h) * 0.38);
      } else {
        ctx.save();
        ctx.font = 'bold ' + Math.max(8, Math.floor(h * 0.64)) + 'px ' + FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(255, 253, 248, 0.92)';
        ctx.lineWidth = 2.2;
        ctx.strokeText(ch, x + w * 0.5, y + h * 0.54);
        ctx.fillStyle = color;
        ctx.fillText(ch, x + w * 0.5, y + h * 0.54);
        ctx.restore();
      }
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

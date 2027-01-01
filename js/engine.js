(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  let NEXT_UID = 1;

  function dist(x1, y1, x2, y2) {
    const dx = x1 - x2;
    const dy = y1 - y2;
    return Math.sqrt(dx * dx + dy * dy);
  }

  class BoardSim {
    constructor(setup, sideTag, isAI) {
      this.setup = setup;
      this.map = setup.map;
      this.modifier = setup.modifier;
      this.sideTag = sideTag || 'P1';
      this.isAI = Boolean(isAI);

      this.bag = new SHZ.SymmetricBagStream(setup.seed, setup.roster, this.sideTag);
      this.fxRng = SHZ.mulberry32(SHZ.hashSeed(setup.seed, 'sim_' + this.sideTag));

      this.activeTalisman = setup.activePool[0];
      this.passiveTalisman = setup.passivePool[0];
      this.talismanCd = 0;
      this.talismanMaxCd = this.activeTalisman ? this.activeTalisman.cd : 22;

      this.maxHp = 5;
      this.hp = 5;
      this.shields = 1;
      this.spirit = 75; // Comfortable opening for 3 summons!
      this.kills = 0;
      this.wave = 0;
      this.elapsed = 0;
      this.nextWaveTime = 2.5;
      this.waveInterval = 20.0;
      this.spawnQueue = [];
      this.spawnTimer = 0;
      this.dead = false;

      this.bench = [null, null, null, null, null];
      this.cells = [];
      this.enemies = [];
      this.sweepers = []; // Friendly 精卫战魂 from 招妖幡
      this.projectiles = [];
      this.fx = [];       // Visual effects (slashes, lightning, text pops)
      this.opponentBeastIds = new Set(); // For 双兽争锋 modifier

      this._initGrid();
    }

    applyDraft(activeId, passiveId) {
      const a = SHZ.ACTIVE_TALISMANS.find((t) => t.id === activeId) || this.setup.activePool[0];
      const p = SHZ.PASSIVE_TALISMANS.find((t) => t.id === passiveId) || this.setup.passivePool[0];
      this.activeTalisman = a;
      this.passiveTalisman = p;
      this.talismanMaxCd = this._calcMaxCd(a.cd);
      this.talismanCd = 4; // Brief initial warmup

      if (this.modifier.id === 'lingshu_liuzhuan') {
        this.spirit += 25;
      }
      if (p.id === 'hetu_luoshu') {
        this.spirit += 15;
      }
      if (p.id === 'bixie_wood') {
        this.maxHp = 6;
        this.hp = 6;
        this.shields = 2;
      }
      if (p.id === 'kaishan_axe') {
        this._unlockRandomRocks(2);
      }
      if (this.modifier.id === 'lingmai_fudi') {
        // Turn 1 initial open cell into 福地
        const openCells = [];
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            if (this.cells[r][c].unlocked && !this.cells[r][c].isRoad) openCells.push(this.cells[r][c]);
          }
        }
        if (openCells.length) {
          const pick = openCells[Math.floor(this.fxRng() * openCells.length)];
          pick.fudi = true;
        }
      }
    }

    _calcMaxCd(baseCd) {
      let mult = 1.0;
      if (this.modifier.id === 'lingshu_liuzhuan') mult *= 0.75;
      return Math.max(6, +(baseCd * mult).toFixed(1));
    }

    _initGrid() {
      const roadSet = new Set(this.map.path.map((p) => p[0] + ',' + p[1]));
      const openSet = new Set(this.map.initialOpen.map((p) => p[0] + ',' + p[1]));

      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        const row = [];
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const key = c + ',' + r;
          const isRoad = roadSet.has(key);
          row.push({
            col: c,
            row: r,
            isRoad,
            unlocked: isRoad ? false : openSet.has(key),
            fudi: false,
            craterTimer: 0,
            unit: null
          });
        }
        this.cells.push(row);
      }
    }

    _unlockRandomRocks(count) {
      const rocks = [];
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = this.cells[r][c];
          if (!cell.isRoad && !cell.unlocked) rocks.push(cell);
        }
      }
      for (let i = 0; i < count && rocks.length > 0; i++) {
        // Prefer rocks adjacent to already unlocked cells!
        rocks.sort((a, b) => this._adjUnlockedScore(b) - this._adjUnlockedScore(a));
        const chosen = rocks.shift();
        chosen.unlocked = true;
        chosen.fudi = SHZ.isCellFudi(this.setup.seed, chosen.col, chosen.row, this.modifier.id);
      }
    }

    _adjUnlockedScore(cell) {
      let s = 0;
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      for (const d of dirs) {
        const nc = cell.col + d[0];
        const nr = cell.row + d[1];
        if (nc >= 0 && nc < SHZ.GRID_COLS && nr >= 0 && nr < SHZ.GRID_ROWS) {
          if (this.cells[nr][nc].unlocked) s += (d[1] === 0 ? 3 : 1);
          if (this.cells[nr][nc].isRoad) s += 2;
        }
      }
      return s;
    }

    getSummonCost() {
      let cost = SHZ.SUMMON_COST;
      if (this.passiveTalisman && this.passiveTalisman.id === 'hetu_luoshu') cost -= 4;
      return cost;
    }

    countBeastsOnBoard() {
      let cnt = 0;
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.cells[r][c].unit;
          if (u && u.type === 'beast') cnt++;
        }
      }
      return cnt;
    }

    getBoardBeastIdSet() {
      const s = new Set();
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.cells[r][c].unit;
          if (u && u.type === 'beast') s.add(u.beastId);
        }
      }
      return s;
    }

    summonBatch() {
      if (this.dead) return { ok: false, reason: '对局已结束' };
      const emptyIndices = [];
      for (let i = 0; i < this.bench.length; i++) {
        if (!this.bench[i]) emptyIndices.push(i);
      }
      if (emptyIndices.length === 0) {
        return { ok: false, reason: '备战席已满，请先上阵或炼化字牌' };
      }
      const fullCost = this.getSummonCost();
      // Pro-rate fairly if fewer than 5 bench slots are open!
      const actualCost = Math.max(5, Math.ceil((fullCost * emptyIndices.length) / 5));
      if (this.spirit < actualCost) {
        return { ok: false, reason: '灵气不足（需 ' + actualCost + ' 灵气）' };
      }
      this.spirit -= actualCost;

      const chaohuang = this.modifier.id === 'baishou_chaohuang' && this.countBeastsOnBoard() >= 3;
      for (const slotIdx of emptyIndices) {
        const card = this.bag.drawOne(chaohuang);
        this.bench[slotIdx] = Object.assign({ uid: NEXT_UID++ }, card);
      }
      if (!this.isAI) SHZ.sfx.summon();
      return { ok: true, count: emptyIndices.length };
    }

    recycleFromBench(benchIdx) {
      const card = this.bench[benchIdx];
      if (!card) return false;
      this.bench[benchIdx] = null;
      this.spirit += 5;
      if (!this.isAI) SHZ.sfx.clack();
      return true;
    }

    recycleFromBoard(col, row) {
      if (col < 0 || col >= SHZ.GRID_COLS || row < 0 || row >= SHZ.GRID_ROWS) return false;
      const cell = this.cells[row][col];
      if (!cell.unit) return false;
      const u = cell.unit;
      if (u.type === 'beast_right') {
        return this.recycleFromBoard(u.masterCol, u.masterRow);
      }
      if (u.type === 'beast') {
        cell.unit = null;
        if (col + 1 < SHZ.GRID_COLS && this.cells[row][col + 1].unit && this.cells[row][col + 1].unit.uid === u.uid) {
          this.cells[row][col + 1].unit = null;
        }
        this.spirit += 14 + u.level * 2;
      } else {
        cell.unit = null;
        this.spirit += 4 + (u.star || 1) * 3;
      }
      this._pushFx({ kind: 'text', col, row, text: '炼化+灵', color: '#f7dc6f', ttl: 0.7 });
      if (!this.isAI) SHZ.sfx.clack();
      return true;
    }

    // Place a bench card onto board cell (col, row)
    placeBenchCard(benchIdx, col, row) {
      const card = this.bench[benchIdx];
      if (!card) return { ok: false };
      if (col < 0 || col >= SHZ.GRID_COLS || row < 0 || row >= SHZ.GRID_ROWS) return { ok: false };
      const cell = this.cells[row][col];
      if (cell.isRoad) return { ok: false, reason: '古道上无法布阵' };

      // Tool: 凿 (Chisel)
      if (card.kind === 'tool' && card.unitId === 'chisel') {
        if (!cell.unlocked) {
          cell.unlocked = true;
          cell.fudi = SHZ.isCellFudi(this.setup.seed, col, row, this.modifier.id);
          this.bench[benchIdx] = null;
          if (this.passiveTalisman && this.passiveTalisman.id === 'kaishan_axe') {
            this.spirit += 10;
            this._pushFx({ kind: 'text', col, row, text: '+10灵', color: '#82e0aa', ttl: 0.9 });
          }
          if (cell.fudi) {
            this._pushFx({ kind: 'text', col, row, text: '灵脉福地！', color: '#f1c40f', ttl: 1.2 });
          } else {
            this._pushFx({ kind: 'ring', col, row, color: '#bdc3c7', radius: 0.7, ttl: 0.35 });
          }
          if (!this.isAI) SHZ.sfx.dig();
          return { ok: true, action: 'dig' };
        }
        // If all rocks unlocked (or player drops chisel on an existing unit to polish weapon)
        const targetUnit = this._resolveMasterUnit(cell);
        if (targetUnit && targetUnit.type !== 'beast_part' && !this._hasAnyLockedCells()) {
          targetUnit.polishBonus = (targetUnit.polishBonus || 0) + 0.15;
          this.bench[benchIdx] = null;
          this._pushFx({ kind: 'text', col, row, text: '淬炼+15%', color: '#f39c12', ttl: 0.9 });
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'polish' };
        }
        return { ok: false, reason: '请将「凿」拖到未开启的灰岩格上' };
      }

      if (!cell.unlocked) return { ok: false, reason: '该地块尚未用「凿」开启' };
      if (cell.craterTimer > 0) return { ok: false, reason: '地块被妖王震裂封锁中' };

      const existing = this._resolveMasterUnit(cell);

      // Dropping onto empty cell
      if (!existing) {
        this.bench[benchIdx] = null;
        if (card.kind === 'base') {
          cell.unit = this._createBaseUnit(card.unitId, card.star || 1, col, row);
          if (!this.isAI) SHZ.sfx.clack();
          return { ok: true, action: 'place' };
        } else if (card.kind === 'beast_part') {
          cell.unit = {
            uid: NEXT_UID++,
            type: 'beast_part',
            char: card.char,
            col,
            row
          };
          const fused = this._tryBeastFusionAt(col, row);
          if (!fused && !this.isAI) SHZ.sfx.clack();
          return { ok: true, action: fused ? 'beast_fuse' : 'place_part', beast: fused };
        }
      }

      // Dropping base card onto identical base unit -> Merge!
      if (card.kind === 'base' && existing.type === 'base' && existing.unitId === card.unitId && existing.star === (card.star || 1)) {
        if (existing.star >= SHZ.MAX_STAR) return { ok: false, reason: '已达最高星级' };
        this.bench[benchIdx] = null;
        this._upgradeBaseUnit(existing);
        return { ok: true, action: 'merge' };
      }

      // Dropping beast_part directly onto an already-awakened matching Beast -> Soul Infusion (+2 Lv)!
      if (card.kind === 'beast_part' && existing.type === 'beast') {
        const bDef = SHZ.BEAST_MAP[existing.beastId];
        if (bDef && bDef.chars.includes(card.char)) {
          this.bench[benchIdx] = null;
          existing.level += 2;
          existing.atkCount = bDef.skillEvery - 1; // Next hit unleashes ultimate!
          this._pushFx({ kind: 'text', col: existing.col + 0.5, row: existing.row, text: '兽魂灌注 Lv+2!', color: '#f1c40f', ttl: 1.1 });
          this._pushFx({ kind: 'ring', col: existing.col + 0.5, row: existing.row, color: bDef.accent, radius: 1.3, ttl: 0.45 });
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'infuse' };
        }
      }

      return { ok: false, reason: '目标格已有其他单位' };
    }

    // Drag a board unit from (c1, r1) to (c2, r2)
    moveBoardUnit(c1, r1, c2, r2) {
      if (c1 === c2 && r1 === r2) return { ok: false };
      if (c2 < 0 || c2 >= SHZ.GRID_COLS || r2 < 0 || r2 >= SHZ.GRID_ROWS) return { ok: false };
      const srcCell = this.cells[r1][c1];
      const dstCell = this.cells[r2][c2];
      if (!srcCell.unit || dstCell.isRoad || !dstCell.unlocked || dstCell.craterTimer > 0) return { ok: false };

      const srcMaster = this._resolveMasterUnit(srcCell);
      if (!srcMaster) return { ok: false };

      // Moving a 1x2 Beast plaque to an empty 1x2 horizontal pair
      if (srcMaster.type === 'beast') {
        const sc = srcMaster.col;
        const sr = srcMaster.row;
        let tc = c2;
        if (tc >= SHZ.GRID_COLS - 1) tc = SHZ.GRID_COLS - 2;
        const leftDst = this.cells[r2][tc];
        const rightDst = this.cells[r2][tc + 1];
        if (leftDst.isRoad || rightDst.isRoad || !leftDst.unlocked || !rightDst.unlocked) return { ok: false };
        if (leftDst.craterTimer > 0 || rightDst.craterTimer > 0) return { ok: false };

        const leftOcc = leftDst.unit && leftDst.unit.uid !== srcMaster.uid;
        const rightOcc = rightDst.unit && rightDst.unit.uid !== srcMaster.uid;
        if (leftOcc || rightOcc) return { ok: false };

        this.cells[sr][sc].unit = null;
        this.cells[sr][sc + 1].unit = null;
        srcMaster.col = tc;
        srcMaster.row = r2;
        srcMaster.cd = Math.max(srcMaster.cd, 0.35);
        leftDst.unit = srcMaster;
        rightDst.unit = { uid: srcMaster.uid, type: 'beast_right', masterCol: tc, masterRow: r2, ref: srcMaster };
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'move_beast' };
      }

      const dstMaster = this._resolveMasterUnit(dstCell);

      // Merge two identical base units on board
      if (dstMaster && srcMaster.type === 'base' && dstMaster.type === 'base' &&
          srcMaster.unitId === dstMaster.unitId && srcMaster.star === dstMaster.star && srcMaster.star < SHZ.MAX_STAR) {
        srcCell.unit = null;
        this._upgradeBaseUnit(dstMaster);
        return { ok: true, action: 'merge' };
      }

      // Infuse a board beast_part into an awakened matching Beast
      if (dstMaster && srcMaster.type === 'beast_part' && dstMaster.type === 'beast') {
        const bDef = SHZ.BEAST_MAP[dstMaster.beastId];
        if (bDef && bDef.chars.includes(srcMaster.char)) {
          srcCell.unit = null;
          dstMaster.level += 2;
          dstMaster.atkCount = bDef.skillEvery - 1;
          this._pushFx({ kind: 'text', col: dstMaster.col + 0.5, row: dstMaster.row, text: '兽魂灌注 Lv+2!', color: '#f1c40f', ttl: 1.1 });
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'infuse' };
        }
      }

      // Move to empty cell
      if (!dstCell.unit) {
        srcCell.unit = null;
        srcMaster.col = c2;
        srcMaster.row = r2;
        if (srcMaster.type === 'base') srcMaster.cd = Math.max(srcMaster.cd, 0.35);
        dstCell.unit = srcMaster;
        if (srcMaster.type === 'beast_part') {
          const fused = this._tryBeastFusionAt(c2, r2);
          if (fused) return { ok: true, action: 'beast_fuse', beast: fused };
        }
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'move' };
      }

      // Swap two 1x1 units!
      if (dstMaster && dstMaster.type !== 'beast') {
        srcCell.unit = dstMaster;
        dstMaster.col = c1;
        dstMaster.row = r1;
        if (dstMaster.type === 'base') dstMaster.cd = Math.max(dstMaster.cd, 0.35);

        dstCell.unit = srcMaster;
        srcMaster.col = c2;
        srcMaster.row = r2;
        if (srcMaster.type === 'base') srcMaster.cd = Math.max(srcMaster.cd, 0.35);

        let fused = null;
        if (srcMaster.type === 'beast_part') fused = this._tryBeastFusionAt(c2, r2);
        if (!fused && dstMaster.type === 'beast_part') fused = this._tryBeastFusionAt(c1, r1);
        if (!fused && !this.isAI) SHZ.sfx.clack();
        return { ok: true, action: fused ? 'beast_fuse' : 'swap', beast: fused };
      }

      return { ok: false };
    }

    _hasAnyLockedCells() {
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          if (!this.cells[r][c].isRoad && !this.cells[r][c].unlocked) return true;
        }
      }
      return false;
    }

    _resolveMasterUnit(cell) {
      if (!cell || !cell.unit) return null;
      if (cell.unit.type === 'beast_right') return cell.unit.ref;
      return cell.unit;
    }

    _createBaseUnit(unitId, star, col, row) {
      const def = SHZ.BASE_UNITS[unitId];
      return {
        uid: NEXT_UID++,
        type: 'base',
        unitId,
        char: def.char,
        star: star || 1,
        col,
        row,
        cd: 0.25 + this.fxRng() * 0.25,
        polishBonus: 0,
        buffRangePerm: 0,
        buffRangeTimer: 0,
        buffSpdTimer: 0,
        frenzyTimer: 0,
        slowTimer: 0,
        freezeTimer: 0
      };
    }

    _upgradeBaseUnit(unit) {
      unit.star += 1;
      if (this.passiveTalisman && this.passiveTalisman.id === 'xingtian_drum') {
        unit.frenzyTimer = 4.0;
      }
      this._pushFx({
        kind: 'ring',
        col: unit.col,
        row: unit.row,
        color: '#f1c40f',
        radius: 0.85,
        ttl: 0.4
      });
      this._pushFx({
        kind: 'text',
        col: unit.col,
        row: unit.row,
        text: unit.char + ' ★' + unit.star,
        color: '#f9e79f',
        ttl: 0.8
      });
      if (!this.isAI) SHZ.sfx.merge();
    }

    // Check left/right neighbors of (col, row) for a matching dual-character Beast!
    // Supports BOTH left+right and reversed right+left placement automatically!
    _tryBeastFusionAt(col, row) {
      const centerCell = this.cells[row][col];
      if (!centerCell.unit || centerCell.unit.type !== 'beast_part') return null;

      const candidates = [];
      if (col - 1 >= 0) {
        const leftCell = this.cells[row][col - 1];
        if (!leftCell.isRoad && leftCell.unlocked && leftCell.unit && leftCell.unit.type === 'beast_part') {
          candidates.push({ leftCol: col - 1, rightCol: col, cA: leftCell.unit.char, cB: centerCell.unit.char });
        }
      }
      if (col + 1 < SHZ.GRID_COLS) {
        const rightCell = this.cells[row][col + 1];
        if (!rightCell.isRoad && rightCell.unlocked && rightCell.unit && rightCell.unit.type === 'beast_part') {
          candidates.push({ leftCol: col, rightCol: col + 1, cA: centerCell.unit.char, cB: rightCell.unit.char });
        }
      }

      for (const cand of candidates) {
        const matched = this._findMatchingBeast(cand.cA, cand.cB);
        if (matched) {
          return this._awakenBeast(matched, cand.leftCol, row);
        }
      }
      return null;
    }

    _findMatchingBeast(ch1, ch2) {
      if (ch1 === ch2) return null; // All 12 beasts have 2 distinct characters
      for (const b of SHZ.BEASTS) {
        if ((b.chars[0] === ch1 && b.chars[1] === ch2) || (b.chars[0] === ch2 && b.chars[1] === ch1)) {
          return b;
        }
      }
      return null;
    }

    _awakenBeast(beastDef, leftCol, row) {
      const divine = this.modifier.id === 'tiangong_zhuqi';
      const beastUnit = {
        uid: NEXT_UID++,
        type: 'beast',
        beastId: beastDef.id,
        level: 1,
        xp: 0,
        xpNeed: 42,
        atkCount: 0,
        cd: 0.2,
        col: leftCol,
        row,
        taotieBonus: 0,
        divineWeapon: divine,
        polishBonus: 0,
        buffRangePerm: 0,
        buffRangeTimer: 0,
        buffSpdTimer: 0,
        slowTimer: 0,
        freezeTimer: 0
      };

      this.cells[row][leftCol].unit = beastUnit;
      this.cells[row][leftCol + 1].unit = {
        uid: beastUnit.uid,
        type: 'beast_right',
        masterCol: leftCol,
        masterRow: row,
        ref: beastUnit
      };

      this._pushFx({
        kind: 'ring',
        col: leftCol + 0.5,
        row,
        color: beastDef.rarity === 'gold' ? '#f1c40f' : '#bb8fce',
        radius: 1.75,
        ttl: 0.65
      });
      this._pushFx({
        kind: 'text',
        col: leftCol + 0.5,
        row: row - 0.2,
        text: '【' + beastDef.name + '】降世！',
        color: beastDef.rarity === 'gold' ? '#ffd700' : '#e8daef',
        ttl: 1.4
      });
      if (!this.isAI) SHZ.sfx.beastAwaken(beastDef.rarity === 'gold');
      return beastDef;
    }

    // Active Talisman Execution
    castActiveTalisman(targetInfo) {
      if (this.dead || !this.activeTalisman || this.talismanCd > 0) {
        return { ok: false, reason: '灵宝冷却中' };
      }
      const tal = this.activeTalisman;
      const info = targetInfo || {};

      if (tal.id === 'kunlun_mirror') {
        this.talismanCd = this.talismanMaxCd;
        if (!this.isAI) SHZ.sfx.talisman();
        return {
          ok: true,
          crossEvent: {
            kind: 'kunlun_freeze',
            targetCol: info.col,
            targetRow: info.row,
            duration: 3.5
          }
        };
      }

      if (tal.id === 'yaofan') {
        this.talismanCd = this.talismanMaxCd;
        // Spawn friendly 精卫战魂 marching backwards from Sacred Tree
        this.sweepers.push({
          uid: NEXT_UID++,
          char: '卫',
          pathProgress: this.map.path.length - 1,
          speed: 3.4,
          dmg: 120 + this.wave * 35
        });
        this._pushFx({
          kind: 'text',
          col: this.map.path[this.map.path.length - 1][0],
          row: this.map.path[this.map.path.length - 1][1],
          text: '精卫护道！',
          color: '#5dade2',
          ttl: 1.2
        });
        if (!this.isAI) SHZ.sfx.talisman();
        return {
          ok: true,
          crossEvent: {
            kind: 'yaofan_rhino',
            wave: Math.max(1, this.wave)
          }
        };
      }

      if (tal.id === 'chongming_feather') {
        let targetUnit = null;
        if (typeof info.col === 'number' && typeof info.row === 'number') {
          const cell = this.cells[info.row] && this.cells[info.row][info.col];
          targetUnit = this._resolveMasterUnit(cell);
        }
        if (!targetUnit || !this._isUnitRanged(targetUnit)) {
          targetUnit = this._findBestRangedUnit();
        }
        if (!targetUnit) {
          return { ok: false, reason: '场上暂无远程单位（弦/鲲鹏/麒麟/朱雀/毕方/九尾）' };
        }
        this.talismanCd = this.talismanMaxCd;
        targetUnit.buffRangeTimer = 8.0;
        targetUnit.buffSpdTimer = Math.max(targetUnit.buffSpdTimer || 0, 8.0);
        targetUnit.buffRangePerm = Math.min(0.8, (targetUnit.buffRangePerm || 0) + 0.20);
        const cx = targetUnit.type === 'beast' ? targetUnit.col + 0.5 : targetUnit.col;
        this._pushFx({ kind: 'text', col: cx, row: targetUnit.row, text: '重明赐羽·射程翻倍！', color: '#f39c12', ttl: 1.2 });
        this._pushFx({ kind: 'ring', col: cx, row: targetUnit.row, color: '#f39c12', radius: 1.3, ttl: 0.5 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      if (tal.id === 'shennong_cauldron') {
        this.talismanCd = this.talismanMaxCd;
        this.spirit += 42;
        const emptyIdx = this.bench.findIndex((x) => x === null);
        if (emptyIdx >= 0) {
          this.bench[emptyIdx] = { uid: NEXT_UID++, kind: 'tool', unitId: 'chisel', char: '凿' };
        }
        this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '神农炼灵 +42', color: '#82e0aa', ttl: 1.2 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      if (tal.id === 'nuwa_stone') {
        this.talismanCd = this.talismanMaxCd;
        this.hp = Math.min(this.maxHp + 1, this.hp + 1);
        const endIdx = this.map.path.length - 1;
        for (const e of this.enemies) {
          if (e.progress >= endIdx - 4.5) {
            e.progress = Math.max(0, e.progress - 2.4);
            e.stunTimer = Math.max(e.stunTimer, 1.2);
          }
        }
        const treePos = this.map.path[endIdx];
        this._pushFx({ kind: 'ring', col: treePos[0], row: treePos[1], color: '#58d68d', radius: 1.8, ttl: 0.6 });
        this._pushFx({ kind: 'text', col: treePos[0], row: treePos[1], text: '女娲补天 ❤+1', color: '#58d68d', ttl: 1.2 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      if (tal.id === 'fenghuo_mat') {
        this.talismanCd = this.talismanMaxCd;
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const u = this.cells[r][c].unit;
            if (u && (u.type === 'base' || u.type === 'beast')) {
              u.buffSpdTimer = Math.max(u.buffSpdTimer || 0, 5.5);
            }
          }
        }
        this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '风火疾行·全军加速！', color: '#ff7675', ttl: 1.2 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      return { ok: false };
    }

    // Receive opponent's cross-board active talisman!
    applyIncomingCrossEvent(ev) {
      if (!ev || this.dead) return;
      if (ev.kind === 'kunlun_freeze') {
        let target = null;
        if (typeof ev.targetCol === 'number' && typeof ev.targetRow === 'number') {
          const cell = this.cells[ev.targetRow] && this.cells[ev.targetRow][ev.targetCol];
          target = this._resolveMasterUnit(cell);
        }
        if (!target || (target.type !== 'beast' && target.type !== 'base')) {
          // Freeze strongest beast or highest-star soldier
          target = this._findStrongestUnit();
        }
        if (target) {
          target.freezeTimer = Math.max(target.freezeTimer || 0, ev.duration || 3.5);
          const cx = target.type === 'beast' ? target.col + 0.5 : target.col;
          this._pushFx({ kind: 'ring', col: cx, row: target.row, color: '#85c1e9', radius: 1.3, ttl: 0.6 });
          this._pushFx({ kind: 'text', col: cx, row: target.row, text: '昆仑镜·冰封3.5s！', color: '#85c1e9', ttl: 1.4 });
        }
      } else if (ev.kind === 'yaofan_rhino') {
        const w = ev.wave || Math.max(1, this.wave);
        const baseHp = this._waveBaseHp(w) * 4.5;
        this.enemies.push({
          uid: NEXT_UID++,
          char: '犀',
          isElite: true,
          isBoss: false,
          hp: baseHp,
          maxHp: baseHp,
          speed: 0.92,
          armor: 0.15,
          progress: 0,
          stunTimer: 0,
          slowTimer: 0,
          slowPct: 0,
          burnTimer: 0,
          burnDps: 0,
          vulnTimer: 0,
          reward: 14,
          color: '#d35400'
        });
        const p0 = this.map.path[0];
        this._pushFx({ kind: 'text', col: p0[0], row: p0[1], text: '敌方招妖·蛮荒犀妖！', color: '#e67e22', ttl: 1.4 });
      } else if (ev.kind === 'swap_talisman') {
        const found = SHZ.ACTIVE_TALISMANS.find((t) => t.id === ev.newActiveId);
        if (found) {
          this.activeTalisman = found;
          this.talismanMaxCd = this._calcMaxCd(found.cd);
          this.talismanCd = Math.max(0, this.talismanCd * 0.5);
          this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '颠倒阴阳·互换灵宝！', color: '#bb8fce', ttl: 1.5 });
        }
      }
    }

    _isUnitRanged(u) {
      if (!u) return false;
      if (u.type === 'base') return Boolean(SHZ.BASE_UNITS[u.unitId] && SHZ.BASE_UNITS[u.unitId].isRanged);
      if (u.type === 'beast') return Boolean(SHZ.BEAST_MAP[u.beastId] && SHZ.BEAST_MAP[u.beastId].isRanged);
      return false;
    }

    _findBestRangedUnit() {
      let best = null;
      let bestScore = -1;
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.cells[r][c].unit;
          if (u && this._isUnitRanged(u)) {
            const sc = u.type === 'beast' ? 100 + u.level * 10 : u.star * 10;
            if (sc > bestScore) {
              bestScore = sc;
              best = u;
            }
          }
        }
      }
      return best;
    }

    _findStrongestUnit() {
      let best = null;
      let bestScore = -1;
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.cells[r][c].unit;
          if (u && (u.type === 'beast' || (u.type === 'base' && u.unitId !== 'farm'))) {
            const sc = u.type === 'beast' ? 200 + u.level * 15 : u.star * 20;
            if (sc > bestScore) {
              bestScore = sc;
              best = u;
            }
          }
        }
      }
      return best;
    }

    _waveBaseHp(w) {
      // Smooth curve from early skirmish to late-game intensity
      return Math.round(52 * Math.pow(1.26, w - 1) + (w - 1) * 18);
    }

    _startNextWave() {
      this.wave += 1;
      const w = this.wave;
      const baseHp = this._waveBaseHp(w);
      const count = Math.min(28, 9 + Math.floor(w * 1.6));
      const mobChars = this.map.mobChars;

      for (let i = 0; i < count; i++) {
        const ch = mobChars[(w + i) % mobChars.length];
        const isFast = ch === '虾' || ch === '魅' || ch === '鬼';
        const isTank = ch === '蟹' || ch === '魉' || ch === '煞';
        this.spawnQueue.push({
          char: ch,
          isBoss: false,
          hp: Math.round(baseHp * (isTank ? 1.32 : (isFast ? 0.82 : 1.0))),
          speed: (isFast ? 1.28 : (isTank ? 0.88 : 1.06)) + Math.min(0.35, w * 0.015),
          armor: isTank ? 0.12 : 0,
          reward: w <= 3 ? 5 : 4,
          color: '#1b1f24'
        });
      }

      // Every 4th wave: Boss Yao King!
      if (w % 4 === 0) {
        const bossDef = SHZ.BOSSES[(Math.floor(w / 4) - 1) % SHZ.BOSSES.length];
        const bhp = Math.round(baseHp * bossDef.hpMult);
        this.spawnQueue.push({
          char: bossDef.char,
          bossId: bossDef.id,
          bossName: bossDef.name,
          isBoss: true,
          hp: bhp,
          speed: bossDef.speed,
          armor: 0.10,
          reward: 32,
          color: bossDef.color,
          skillCd: 4.5
        });
        this._pushFx({
          kind: 'banner',
          text: '⚠ 妖王降临：' + bossDef.name,
          color: '#ff7675',
          ttl: 2.4
        });
      }

      this.nextWaveTime = this.elapsed + this.waveInterval;
      return w;
    }

    step(dt) {
      if (this.dead) return null;
      const events = [];
      this.elapsed += dt;

      if (this.talismanCd > 0) {
        this.talismanCd = Math.max(0, this.talismanCd - dt);
      }

      // Update crater timers on grid
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          if (this.cells[r][c].craterTimer > 0) {
            this.cells[r][c].craterTimer = Math.max(0, this.cells[r][c].craterTimer - dt);
          }
        }
      }

      // Wave clock
      const maxWaves = this.setup.endless ? 9999 : 16;
      if (this.elapsed >= this.nextWaveTime && this.wave < maxWaves) {
        const newWave = this._startNextWave();
        events.push({ type: 'wave_start', wave: newWave });
      }

      if (!this.setup.endless && this.wave >= 16 && this.spawnQueue.length === 0 && this.enemies.length === 0 && !this.clearedAll) {
        this.clearedAll = true;
        events.push({ type: 'victory_clear', wave: this.wave });
      }

      // Spawn monsters from queue
      if (this.spawnQueue.length > 0) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          const spec = this.spawnQueue.shift();
          this.spawnTimer = spec.isBoss ? 1.1 : Math.max(0.36, 0.72 - this.wave * 0.015);
          this.enemies.push({
            uid: NEXT_UID++,
            char: spec.char,
            bossId: spec.bossId || null,
            bossName: spec.bossName || null,
            isBoss: Boolean(spec.isBoss),
            isElite: false,
            hp: spec.hp,
            maxHp: spec.hp,
            speed: spec.speed,
            armor: spec.armor || 0,
            shieldTimer: 0,
            skillCd: spec.skillCd || 5.0,
            progress: 0,
            stunTimer: 0,
            slowTimer: 0,
            slowPct: 0,
            burnTimer: 0,
            burnDps: 0,
            vulnTimer: 0,
            reward: spec.reward,
            color: spec.color
          });
        }
      }

      // Update friendly sweepers (精卫战魂)
      for (let i = this.sweepers.length - 1; i >= 0; i--) {
        const sw = this.sweepers[i];
        sw.pathProgress -= sw.speed * dt;
        for (const e of this.enemies) {
          if (!e.hitBySweeper && Math.abs(e.progress - sw.pathProgress) < 0.65) {
            e.hitBySweeper = sw.uid;
            this._damageEnemy(e, sw.dmg, null, true);
            e.stunTimer = Math.max(e.stunTimer, 0.45);
          }
        }
        if (sw.pathProgress <= 0) {
          this.sweepers.splice(i, 1);
        }
      }

      // Update enemies
      const maxPathIdx = this.map.path.length - 1;
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (e.hp <= 0) {
          this.enemies.splice(i, 1);
          continue;
        }

        if (e.burnTimer > 0) {
          e.burnTimer -= dt;
          this._damageEnemy(e, e.burnDps * dt, null, false);
          if (e.hp <= 0) {
            this.enemies.splice(i, 1);
            continue;
          }
        }

        if (e.vulnTimer > 0) e.vulnTimer = Math.max(0, e.vulnTimer - dt);
        if (e.shieldTimer > 0) e.shieldTimer = Math.max(0, e.shieldTimer - dt);
        if (e.slowTimer > 0) e.slowTimer = Math.max(0, e.slowTimer - dt);

        // Boss active skills!
        if (e.isBoss) {
          if (e.bossId === 'hundun') {
            e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.012 * dt);
          }
          e.skillCd -= dt;
          if (e.skillCd <= 0) {
            e.skillCd = 5.6;
            this._triggerBossSkill(e);
          }
        }

        if (e.stunTimer > 0) {
          e.stunTimer = Math.max(0, e.stunTimer - dt);
        } else {
          const spdMult = e.slowTimer > 0 ? (1 - e.slowPct) : 1.0;
          e.progress += e.speed * spdMult * dt;
        }

        // Reached Sacred Tree!
        if (e.progress >= maxPathIdx) {
          if (this.shields > 0) {
            // Ad-free symmetric 护木令 shockwave!
            this.shields -= 1;
            const pushDist = (this.passiveTalisman && this.passiveTalisman.id === 'bixie_wood') ? 4.2 : 2.8;
            for (const other of this.enemies) {
              if (other.progress >= maxPathIdx - 5.0) {
                other.progress = Math.max(0, other.progress - pushDist);
                other.stunTimer = Math.max(other.stunTimer, 1.5);
                this._damageEnemy(other, other.maxHp * 0.18, null, true);
              }
            }
            const tp = this.map.path[maxPathIdx];
            this._pushFx({ kind: 'ring', col: tp[0], row: tp[1], color: '#f1c40f', radius: 2.2, ttl: 0.7 });
            this._pushFx({ kind: 'text', col: tp[0], row: tp[1], text: '护木令震退群妖！', color: '#f1c40f', ttl: 1.5 });
            if (!this.isAI) SHZ.sfx.talisman();
          } else {
            const dmg = e.isBoss ? 2 : 1;
            this.hp = Math.max(0, this.hp - dmg);
            this.enemies.splice(i, 1);
            const tp = this.map.path[maxPathIdx];
            this._pushFx({ kind: 'text', col: tp[0], row: tp[1], text: '神木受损 -' + dmg, color: '#e74c3c', ttl: 1.2 });
            if (!this.isAI) SHZ.sfx.leak();
            events.push({ type: 'leak', hp: this.hp });
            if (this.hp <= 0) {
              this.dead = true;
              events.push({ type: 'defeat' });
              return events;
            }
          }
        }
      }

      // Precompute neighbor auras (麒麟 damage aura, 青龙 speed aura)
      const dmgAuraGrid = Array.from({ length: SHZ.GRID_ROWS }, () => Array(SHZ.GRID_COLS).fill(0));
      const spdAuraGrid = Array.from({ length: SHZ.GRID_ROWS }, () => Array(SHZ.GRID_COLS).fill(0));
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.cells[r][c].unit;
          if (u && u.type === 'beast') {
            if (u.beastId === 'qilin') this._applyBeastAura(dmgAuraGrid, c, r, 0.18);
            if (u.beastId === 'qinglong') this._applyBeastAura(spdAuraGrid, c, r, 0.12);
          }
        }
      }

      // Step all units on board
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = this.cells[r][c];
          const u = cell.unit;
          if (!u || u.type === 'beast_right' || u.type === 'beast_part') continue;

          if (u.animTimer > 0) u.animTimer = Math.max(0, u.animTimer - dt);
          if (u.buffRangeTimer > 0) u.buffRangeTimer = Math.max(0, u.buffRangeTimer - dt);
          if (u.buffSpdTimer > 0) u.buffSpdTimer = Math.max(0, u.buffSpdTimer - dt);
          if (u.frenzyTimer > 0) u.frenzyTimer = Math.max(0, u.frenzyTimer - dt);
          if (u.slowTimer > 0) u.slowTimer = Math.max(0, u.slowTimer - dt);

          if (u.freezeTimer > 0) {
            u.freezeTimer = Math.max(0, u.freezeTimer - dt);
            continue;
          }

          const isFudi = cell.fudi || (u.type === 'beast' && c + 1 < SHZ.GRID_COLS && this.cells[r][c + 1].fudi);
          let spdMult = 1.0 + (u.polishBonus || 0) + spdAuraGrid[r][c];
          if (isFudi) spdMult += 0.25;
          if (u.buffSpdTimer > 0) spdMult += 0.50;
          if (u.frenzyTimer > 0) spdMult += 0.45;
          if (u.slowTimer > 0) spdMult *= 0.65;

          u.cd -= dt * spdMult;
          if (u.cd <= 0) {
            if (u.type === 'base') {
              this._fireBaseUnit(u, dmgAuraGrid[r][c], isFudi);
            } else if (u.type === 'beast') {
              this._fireBeastUnit(u, dmgAuraGrid[r][c], isFudi);
            }
          }
        }
      }

      // Step visual projectiles & FX
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        p.t += dt / p.dur;
        if (p.t >= 1) this.projectiles.splice(i, 1);
      }
      for (let i = this.fx.length - 1; i >= 0; i--) {
        const f = this.fx[i];
        f.ttl -= dt;
        if (f.pendingEcho && f.ttl <= f.echoTriggerAt) {
          const cb = f.pendingEcho;
          f.pendingEcho = null;
          cb();
        }
        if (f.ttl <= 0) this.fx.splice(i, 1);
      }

      return events;
    }

    _applyBeastAura(grid, leftCol, row, val) {
      for (let rr = Math.max(0, row - 1); rr <= Math.min(SHZ.GRID_ROWS - 1, row + 1); rr++) {
        for (let cc = Math.max(0, leftCol - 1); cc <= Math.min(SHZ.GRID_COLS - 1, leftCol + 2); cc++) {
          grid[rr][cc] += val;
        }
      }
    }

    _triggerBossSkill(boss) {
      const pos = this.getEnemyPos(boss);
      if (boss.bossId === 'xiangliu') {
        // Poison slow 2 player towers
        const candidates = [];
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const u = this.cells[r][c].unit;
            if (u && (u.type === 'base' || u.type === 'beast')) candidates.push(u);
          }
        }
        for (let k = 0; k < 2 && candidates.length > 0; k++) {
          const idx = Math.floor(this.fxRng() * candidates.length);
          const u = candidates.splice(idx, 1)[0];
          u.slowTimer = 4.0;
          const cx = u.type === 'beast' ? u.col + 0.5 : u.col;
          this._pushFx({ kind: 'text', col: cx, row: u.row, text: '毒瘴减速', color: '#2ecc71', ttl: 0.9 });
        }
      } else if (boss.bossId === 'xingtian') {
        const empties = [];
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const cell = this.cells[r][c];
            if (!cell.isRoad && cell.unlocked && !cell.unit && cell.craterTimer <= 0) empties.push(cell);
          }
        }
        if (empties.length) {
          const pick = empties[Math.floor(this.fxRng() * empties.length)];
          pick.craterTimer = 7.0;
          this._pushFx({ kind: 'text', col: pick.col, row: pick.row, text: '干戚裂地！', color: '#e74c3c', ttl: 1.1 });
        }
      } else if (boss.bossId === 'jiuying') {
        boss.shieldTimer = 2.6;
        this._pushFx({ kind: 'ring', col: pos.x, row: pos.y, color: '#3498db', radius: 0.9, ttl: 0.5 });
      }
    }

    getEnemyPos(e) {
      const path = this.map.path;
      const idx = Math.max(0, Math.min(path.length - 1, Math.floor(e.progress)));
      const nextIdx = Math.min(path.length - 1, idx + 1);
      const frac = e.progress - idx;
      const p1 = path[idx];
      const p2 = path[nextIdx];
      return {
        x: p1[0] + (p2[0] - p1[0]) * frac,
        y: p1[1] + (p2[1] - p1[1]) * frac
      };
    }

    _fireBaseUnit(u, dmgAura, isFudi) {
      const def = SHZ.BASE_UNITS[u.unitId];
      const starMult = Math.pow(SHZ.MERGE_MULT, u.star - 1);

      // Economy unit: 耕
      if (u.unitId === 'farm') {
        let interval = def.interval;
        if (this.passiveTalisman && this.passiveTalisman.id === 'jubao_basin') interval /= 1.35;
        u.cd = interval;
        const gain = Math.round(def.yieldAmt * starMult);
        this.spirit += gain;
        u.animTimer = 0.35;
        this._pushFx({ kind: 'text', col: u.col, row: u.row - 0.15, text: '+' + gain + '灵', color: '#82e0aa', ttl: 0.75 });
        return;
      }

      let range = def.range * (1 + (u.buffRangePerm || 0));
      if (u.buffRangeTimer > 0) range *= 2.0;

      const target = this._findTargetInRange(u.col, u.row, range, false);
      if (!target) {
        u.cd = 0.12; // Poll again shortly
        return;
      }

      u.cd = def.interval;
      u.animTimer = 0.26;
      const tPos = this.getEnemyPos(target);
      u.aimAngle = Math.atan2(tPos.y - u.row, tPos.x - u.col);

      let dmg = def.atk * starMult * (1 + dmgAura);
      if (this.passiveTalisman && this.passiveTalisman.id === 'xingtian_drum') dmg *= 1.30;

      if (def.stroke === 'slash') {
        this._damageEnemy(target, dmg, null, true);
        this._pushFx({ kind: 'slash', col: tPos.x, row: tPos.y, angle: u.aimAngle, color: def.color, ttl: 0.22 });
      } else if (def.stroke === 'pierce') {
        // Line pierce up to def.pierce enemies along aim direction
        this._linePierceAttack(u.col, u.row, tPos.x, tPos.y, range + 0.6, def.pierce, dmg, null, '#5dade2');
      } else if (def.stroke === 'arrow') {
        this._damageEnemy(target, dmg, null, true);
        this.projectiles.push({ x1: u.col, y1: u.row, x2: tPos.x, y2: tPos.y, color: '#58d68d', t: 0, dur: 0.14 });
      } else if (def.stroke === 'stomp') {
        this._pushFx({ kind: 'ring', col: tPos.x, row: tPos.y, color: '#f39c12', radius: def.aoe, ttl: 0.28 });
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          if (dist(tPos.x, tPos.y, ep.x, ep.y) <= def.aoe) {
            this._damageEnemy(e, dmg, null, true);
            e.slowTimer = Math.max(e.slowTimer, def.slowDur);
            e.slowPct = Math.max(e.slowPct, def.slowPct);
          }
        }
      }
    }

    _fireBeastUnit(u, dmgAura, isFudi) {
      const def = SHZ.BEAST_MAP[u.beastId];
      const cx = u.col + 0.5;
      const cy = u.row;

      let range = def.range * (1 + (u.buffRangePerm || 0));
      if (u.buffRangeTimer > 0) range *= 2.0;

      const preferBoss = u.beastId === 'jiuwei';
      const target = this._findTargetInRange(cx, cy, range, preferBoss);
      if (!target) {
        u.cd = 0.12;
        return;
      }

      u.cd = def.interval;
      u.animTimer = 0.30;
      const tPos = this.getEnemyPos(target);
      u.aimAngle = Math.atan2(tPos.y - cy, tPos.x - cx);

      // Compute Beast Attack with Level, Modifiers, Passives & Divine Weapon
      const lvScale = 1 + (u.level - 1) * (this.passiveTalisman && this.passiveTalisman.id === 'shanhai_scroll' ? 0.22 : 0.18);
      let dmg = def.atk * lvScale * (1 + dmgAura + (u.taotieBonus || 0));
      if (u.divineWeapon) dmg *= 1.35;

      // 龙脉同源: Dragon or Fiend family 2x!
      if (this.modifier.id === 'longmai_tongyuan' && (def.family === 'dragon' || def.family === 'fiend')) {
        dmg *= 2.0;
      }
      // 双兽争锋: Both players field the same beast -> +65%!
      if (this.modifier.id === 'shuangshou_zhengfeng' && this.opponentBeastIds.has(u.beastId)) {
        dmg *= 1.65;
      }

      u.atkCount += 1;
      const skillEvery = Math.max(2, def.skillEvery - (u.divineWeapon ? 1 : 0));
      const isUltimate = u.atkCount >= skillEvery;
      if (isUltimate) u.atkCount = 0;

      this._executeBeastStrike(u, def, cx, cy, target, tPos, range, dmg, isUltimate, isFudi, 1.0);

      // 法天象地: Gold beast ultimate echoes 0.38s later at 65% power!
      if (isUltimate && def.rarity === 'gold' && this.modifier.id === 'fatian_xiangdi') {
        this._pushFx({
          kind: 'echo_timer',
          ttl: 0.42,
          echoTriggerAt: 0.04,
          pendingEcho: () => {
            if (this.dead) return;
            const echoTarget = this._findTargetInRange(cx, cy, range + 0.5, preferBoss);
            if (echoTarget) {
              const ep = this.getEnemyPos(echoTarget);
              this._pushFx({ kind: 'text', col: cx, row: cy - 0.35, text: '法天象地！', color: '#ffd700', ttl: 0.7 });
              this._executeBeastStrike(u, def, cx, cy, echoTarget, ep, range + 0.5, dmg * 0.65, true, isFudi, 0.65);
            }
          }
        });
      }
    }

    _executeBeastStrike(u, def, cx, cy, target, tPos, range, dmg, isUltimate, isFudi, scale) {
      if (isUltimate && !this.isAI && scale >= 1.0) {
        SHZ.sfx.skill();
        this._pushFx({ kind: 'text', col: cx, row: cy - 0.25, text: '【' + def.skillName + '】', color: def.accent, ttl: 0.85 });
      }

      if (def.id === 'zhulong') {
        const mult = isUltimate ? 2.4 : 1.0;
        const hits = this._linePierceAttack(cx, cy, tPos.x, tPos.y, range + 1.0, isUltimate ? 9 : 4, dmg * mult, u, '#ff9f43', isFudi);
        if (isUltimate) {
          for (const h of hits) h.stunTimer = Math.max(h.stunTimer, 0.85);
        }
      } else if (def.id === 'zhuque') {
        this.projectiles.push({ x1: cx, y1: cy, x2: tPos.x, y2: tPos.y, color: '#ff6b6b', t: 0, dur: 0.13 });
        this._damageEnemy(target, dmg, u, true, isFudi);
        if (isUltimate) {
          const targets = this.enemies.slice(0, 4);
          for (const mt of targets) {
            const mp = this.getEnemyPos(mt);
            this._pushFx({ kind: 'ring', col: mp.x, row: mp.y, color: '#ff4757', radius: 1.05, ttl: 0.35 });
            for (const near of this.enemies) {
              const np = this.getEnemyPos(near);
              if (dist(mp.x, mp.y, np.x, np.y) <= 1.05) {
                this._damageEnemy(near, dmg * 1.45, u, true, isFudi);
                near.burnTimer = 3.0;
                near.burnDps = dmg * 0.32;
              }
            }
          }
        }
      } else if (def.id === 'baihu') {
        if (isUltimate) {
          this._pushFx({ kind: 'slash', col: tPos.x, row: tPos.y, angle: 0.7, color: '#feca57', ttl: 0.32 });
          this._pushFx({ kind: 'slash', col: tPos.x, row: tPos.y, angle: -0.7, color: '#feca57', ttl: 0.32 });
          for (const e of this.enemies) {
            const ep = this.getEnemyPos(e);
            if (dist(tPos.x, tPos.y, ep.x, ep.y) <= 1.35) {
              e.vulnTimer = 4.0;
              this._damageEnemy(e, dmg * 2.8, u, true, isFudi);
            }
          }
        } else {
          this._pushFx({ kind: 'slash', col: tPos.x, row: tPos.y, angle: u.aimAngle, color: '#feca57', ttl: 0.20 });
          this._damageEnemy(target, dmg, u, true, isFudi);
        }
      } else if (def.id === 'kunpeng') {
        this.projectiles.push({ x1: cx, y1: cy, x2: tPos.x, y2: tPos.y, color: '#5dade2', t: 0, dur: 0.16 });
        this._damageEnemy(target, dmg, u, true, isFudi);
        if (isUltimate) {
          this._pushFx({ kind: 'ring', col: tPos.x, row: tPos.y, color: '#5dade2', radius: 1.65, ttl: 0.45 });
          for (const e of this.enemies) {
            const ep = this.getEnemyPos(e);
            if (dist(tPos.x, tPos.y, ep.x, ep.y) <= 1.65) {
              this._damageEnemy(e, dmg * 1.5, u, true, isFudi);
              e.progress = Math.max(0, e.progress - (e.isBoss ? 0.55 : 1.45));
            }
          }
        }
      } else if (def.id === 'qilin') {
        this.projectiles.push({ x1: cx, y1: cy, x2: tPos.x, y2: tPos.y, color: '#f7dc6f', t: 0, dur: 0.14 });
        this._damageEnemy(target, dmg, u, true, isFudi);
        if (isUltimate) {
          const picks = this.enemies.slice(0, 5);
          for (const pe of picks) {
            const pp = this.getEnemyPos(pe);
            this._pushFx({ kind: 'bolt', col: pp.x, row: pp.y, color: '#f9e79f', ttl: 0.32 });
            this._damageEnemy(pe, dmg * 1.85, u, true, isFudi);
            pe.stunTimer = Math.max(pe.stunTimer, 0.35);
          }
        }
      } else if (def.id === 'xuanwu') {
        const rad = isUltimate ? 2.25 : 1.1;
        this._pushFx({ kind: 'ring', col: isUltimate ? cx : tPos.x, row: isUltimate ? cy : tPos.y, color: '#48c9b0', radius: rad, ttl: isUltimate ? 0.5 : 0.26 });
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          const refX = isUltimate ? cx : tPos.x;
          const refY = isUltimate ? cy : tPos.y;
          if (dist(refX, refY, ep.x, ep.y) <= rad) {
            this._damageEnemy(e, dmg * (isUltimate ? 1.8 : 1.0), u, true, isFudi);
            if (isUltimate) {
              e.stunTimer = Math.max(e.stunTimer, e.isBoss ? 0.75 : 1.4);
            }
            e.slowTimer = Math.max(e.slowTimer, 2.0);
            e.slowPct = Math.max(e.slowPct, 0.30);
          }
        }
      } else if (def.id === 'taotie') {
        const rad = isUltimate ? 1.55 : 1.1;
        this._pushFx({ kind: 'ring', col: tPos.x, row: tPos.y, color: '#bb8fce', radius: rad, ttl: 0.28 });
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          if (dist(tPos.x, tPos.y, ep.x, ep.y) <= rad) {
            if (!e.isBoss && e.hp / e.maxHp <= 0.18) {
              this._damageEnemy(e, e.hp + 999, u, true, isFudi);
              u.taotieBonus = Math.min(0.60, (u.taotieBonus || 0) + 0.025);
            } else {
              this._damageEnemy(e, dmg * (isUltimate ? 2.1 : 1.0), u, true, isFudi);
            }
          }
        }
      } else if (def.id === 'qiongqi') {
        this._linePierceAttack(cx, cy, tPos.x, tPos.y, range + 0.5, isUltimate ? 4 : 2, dmg * (isUltimate ? 1.9 : 1.0), u, '#d7bde2', isFudi);
        if (isUltimate || this.fxRng() < 0.22) {
          const bonus = isUltimate ? 9 : 6;
          this.spirit += bonus;
          this._pushFx({ kind: 'text', col: cx, row: cy - 0.15, text: '+' + bonus + '灵', color: '#f7dc6f', ttl: 0.75 });
        }
      } else if (def.id === 'yinglong') {
        const hits = this._linePierceAttack(cx, cy, tPos.x, tPos.y, range + 0.7, 4, dmg * (isUltimate ? 2.0 : 1.0), u, '#85c1e9', isFudi);
        if (isUltimate) {
          for (const h of hits) {
            h.progress = Math.max(0, h.progress - (h.isBoss ? 0.25 : 0.65));
            h.slowTimer = Math.max(h.slowTimer, 2.2);
            h.slowPct = Math.max(h.slowPct, 0.35);
          }
        }
      } else if (def.id === 'qinglong') {
        const strikes = isUltimate ? 3 : 1;
        for (let s = 0; s < strikes; s++) {
          this._damageEnemy(target, dmg, u, true, isFudi);
        }
        this._pushFx({ kind: 'slash', col: tPos.x, row: tPos.y, angle: u.aimAngle, color: '#82e0aa', ttl: 0.22 });
      } else if (def.id === 'bifang') {
        const bounces = isUltimate ? 5 : 3;
        let curX = cx;
        let curY = cy;
        const visited = new Set();
        let curTarget = target;
        for (let b = 0; b < bounces && curTarget; b++) {
          visited.add(curTarget.uid);
          const cp = this.getEnemyPos(curTarget);
          this.projectiles.push({ x1: curX, y1: curY, x2: cp.x, y2: cp.y, color: '#f8c471', t: 0, dur: 0.14 });
          this._damageEnemy(curTarget, dmg * (isUltimate ? 1.35 : Math.pow(0.88, b)), u, true, isFudi);
          curX = cp.x;
          curY = cp.y;
          curTarget = this.enemies.find((e) => e.hp > 0 && !visited.has(e.uid) && dist(curX, curY, this.getEnemyPos(e).x, this.getEnemyPos(e).y) <= 2.4);
        }
      } else if (def.id === 'jiuwei') {
        this.projectiles.push({ x1: cx, y1: cy, x2: tPos.x, y2: tPos.y, color: '#f5b7b1', t: 0, dur: 0.15 });
        const pctBonus = Math.min(dmg * 2.2, target.hp * 0.04);
        let total = dmg + pctBonus;
        if (isUltimate) {
          total *= 2.1;
          if (!target.isBoss && target.hp / target.maxHp < 0.25) total += target.hp;
        }
        this._damageEnemy(target, total, u, true, isFudi);
      }
    }

    _linePierceAttack(x1, y1, tx, ty, maxLen, maxTargets, dmg, beastUnit, beamColor, isFudi) {
      const ang = Math.atan2(ty - y1, tx - x1);
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const x2 = x1 + dx * maxLen;
      const y2 = y1 + dy * maxLen;
      this.projectiles.push({ x1, y1, x2, y2, color: beamColor, beam: true, t: 0, dur: 0.18 });

      const hits = [];
      for (const e of this.enemies) {
        if (hits.length >= maxTargets) break;
        const ep = this.getEnemyPos(e);
        const vx = ep.x - x1;
        const vy = ep.y - y1;
        const proj = vx * dx + vy * dy;
        if (proj >= -0.2 && proj <= maxLen) {
          const perp = Math.abs(vx * dy - vy * dx);
          if (perp <= 0.58) {
            this._damageEnemy(e, dmg, beastUnit, true, isFudi);
            hits.push(e);
          }
        }
      }
      return hits;
    }

    _findTargetInRange(cx, cy, range, preferHighHp) {
      let best = null;
      let bestMetric = -Infinity;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const ep = this.getEnemyPos(e);
        if (dist(cx, cy, ep.x, ep.y) <= range) {
          const metric = preferHighHp ? (e.hp + (e.isBoss ? 100000 : 0)) : e.progress;
          if (metric > bestMetric) {
            bestMetric = metric;
            best = e;
          }
        }
      }
      return best;
    }

    _damageEnemy(e, rawDmg, sourceBeast, showPop, isFudi) {
      if (e.hp <= 0) return;
      let mult = 1 - (e.armor || 0);
      if (e.shieldTimer > 0) mult *= 0.60;
      if (e.vulnTimer > 0) mult *= 1.25;
      const finalDmg = Math.max(1, Math.round(rawDmg * mult));
      e.hp -= finalDmg;

      if (showPop && this.fx.length < 28) {
        const ep = this.getEnemyPos(e);
        this._pushFx({
          kind: 'dmg',
          col: ep.x + (this.fxRng() - 0.5) * 0.25,
          row: ep.y - 0.22,
          text: '-' + finalDmg,
          color: e.vulnTimer > 0 ? '#feca57' : '#ffffff',
          ttl: 0.42
        });
      }

      if (sourceBeast && sourceBeast.type === 'beast') {
        let xpGain = e.hp <= 0 ? (e.isBoss ? 48 : 9) : 2;
        if (isFudi) xpGain *= 2.0;
        if (this.passiveTalisman && this.passiveTalisman.id === 'shanhai_scroll') xpGain *= 1.5;
        this._grantBeastXp(sourceBeast, xpGain);
      }

      if (e.hp <= 0) {
        this.kills += 1;
        this.spirit += e.reward || 4;
        // Wave clear bonus with 聚宝灵盆
        if (this.spawnQueue.length === 0 && this.enemies.every((m) => m.hp <= 0 || m.uid === e.uid)) {
          if (this.passiveTalisman && this.passiveTalisman.id === 'jubao_basin') {
            this.spirit += 12;
            this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '清波赏赐 +12灵', color: '#82e0aa', ttl: 1.0 });
          }
        }
      }
    }

    _grantBeastXp(beast, amount) {
      beast.xp += amount;
      while (beast.xp >= beast.xpNeed) {
        beast.xp -= beast.xpNeed;
        beast.level += 1;
        beast.xpNeed = Math.round(beast.xpNeed * 1.32 + 15);
        this._pushFx({
          kind: 'text',
          col: beast.col + 0.5,
          row: beast.row - 0.2,
          text: '升阶 Lv.' + beast.level,
          color: '#ffd700',
          ttl: 0.9
        });
      }
    }

    _pushFx(item) {
      item.maxTtl = item.ttl || 0.5;
      if (this.fx.length > 42) this.fx.shift();
      this.fx.push(item);
    }

    getUnitEffectiveRange(u) {
      if (!u) return 0;
      const master = u.type === 'beast_right' ? u.ref : u;
      if (!master) return 0;
      let baseRange = 0;
      if (master.type === 'base') {
        const def = SHZ.BASE_UNITS[master.unitId];
        baseRange = def ? (def.range || 0) : 0;
      } else if (master.type === 'beast') {
        const def = SHZ.BEAST_MAP[master.beastId];
        baseRange = def ? (def.range || 0) : 0;
      }
      if (baseRange <= 0) return 0;
      let r = baseRange * (1 + (master.buffRangePerm || 0));
      if (master.buffRangeTimer > 0) r *= 2.0;
      return r;
    }

    // Compact network snapshot for real-time 2-phone upper-screen mirror rendering!
    serializeSnapshot() {
      const gridCompact = [];
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = this.cells[r][c];
          if (cell.isRoad) continue;
          let uData = null;
          if (cell.unit && cell.unit.type !== 'beast_right') {
            const u = cell.unit;
            if (u.type === 'base') {
              uData = { t: 'b', id: u.unitId, ch: u.char, s: u.star, frz: u.freezeTimer > 0 ? 1 : 0 };
            } else if (u.type === 'beast_part') {
              uData = { t: 'p', ch: u.char };
            } else if (u.type === 'beast') {
              uData = { t: 'B', id: u.beastId, lv: u.level, dv: u.divineWeapon ? 1 : 0, frz: u.freezeTimer > 0 ? 1 : 0 };
            }
          }
          gridCompact.push({
            c,
            r,
            u: cell.unlocked ? 1 : 0,
            f: cell.fudi ? 1 : 0,
            cr: cell.craterTimer > 0 ? 1 : 0,
            unit: uData
          });
        }
      }

      const mobsCompact = this.enemies.slice(0, 26).map((e) => ({
        ch: e.char,
        B: e.isBoss ? 1 : 0,
        p: +e.progress.toFixed(2),
        hr: Math.max(0, +(e.hp / e.maxHp).toFixed(2)),
        c: e.color,
        st: e.stunTimer > 0 ? 1 : 0
      }));

      return {
        hp: this.hp,
        maxHp: this.maxHp,
        shields: this.shields,
        wave: this.wave,
        kills: this.kills,
        spirit: this.spirit,
        dead: this.dead,
        actId: this.activeTalisman ? this.activeTalisman.id : null,
        pasId: this.passiveTalisman ? this.passiveTalisman.id : null,
        cdRatio: this.talismanMaxCd > 0 ? +(this.talismanCd / this.talismanMaxCd).toFixed(2) : 0,
        beasts: Array.from(this.getBoardBeastIdSet()),
        grid: gridCompact,
        mobs: mobsCompact
      };
    }
  }

  // Fair Rule-Abiding AI Opponent (3 difficulties: easy, normal, hard)
  class FairAIPlayer {
    constructor(sim, difficulty) {
      this.sim = sim;
      this.difficulty = difficulty || 'normal';
      this.thinkTimer = 0.8;
      this.interval = difficulty === 'hard' ? 0.55 : (difficulty === 'easy' ? 1.45 : 0.90);
    }

    autoPickDraft() {
      const act = this.sim.setup.activePool[0];
      const pas = this.sim.setup.passivePool[0];
      this.sim.applyDraft(act.id, pas.id);
    }

    step(dt, onCrossEvent) {
      if (this.sim.dead) return;
      this.thinkTimer -= dt;
      if (this.thinkTimer > 0) return;
      this.thinkTimer = this.interval;

      // 1. Summon when bench is mostly empty and we can afford it
      const emptyCount = this.sim.bench.filter((x) => !x).length;
      if (emptyCount >= 4 && this.sim.spirit >= this.sim.getSummonCost()) {
        this.sim.summonBatch();
        return;
      }

      // 2. Use any chisel (凿) on bench to unlock high-value adjacent rock cells
      const chiselIdx = this.sim.bench.findIndex((c) => c && c.kind === 'tool' && c.unitId === 'chisel');
      if (chiselIdx >= 0) {
        const bestRock = this._findBestRockCell();
        if (bestRock) {
          this.sim.placeBenchCard(chiselIdx, bestRock.col, bestRock.row);
          return;
        } else {
          this.sim.recycleFromBench(chiselIdx);
          return;
        }
      }

      // 3. Place beast_part if its partner is already on board or if we have adjacent open pair!
      for (let i = 0; i < this.sim.bench.length; i++) {
        const card = this.sim.bench[i];
        if (!card || card.kind !== 'beast_part') continue;

        // Infuse into existing awakened beast?
        const existingBeast = this._findBoardBeastMatchingChar(card.char);
        if (existingBeast && (this.difficulty !== 'easy' || this.sim.fxRng() < 0.5)) {
          this.sim.placeBenchCard(i, existingBeast.col, existingBeast.row);
          return;
        }

        // Complete a waiting partner on board!
        const partnerSpot = this._findPartnerAdjacentSpot(card.char);
        if (partnerSpot) {
          this.sim.placeBenchCard(i, partnerSpot.col, partnerSpot.row);
          return;
        }
      }

      // 4. Place base combat / farm units onto good open cells
      for (let i = 0; i < this.sim.bench.length; i++) {
        const card = this.sim.bench[i];
        if (!card || card.kind !== 'base') continue;
        const openSpot = this._findBestOpenCell(card.unitId === 'farm');
        if (openSpot) {
          this.sim.placeBenchCard(i, openSpot.col, openSpot.row);
          return;
        }
        // Board full -> merge onto matching base unit!
        const mergeTarget = this._findBaseMergeTarget(card.unitId, card.star || 1);
        if (mergeTarget) {
          this.sim.placeBenchCard(i, mergeTarget.col, mergeTarget.row);
          return;
        }
      }

      // 5. Place waiting beast_part on a free 1x2 horizontal pair if we have spare room
      const freeCells = this._getAllEmptyUnlockedCells();
      if (freeCells.length >= 2) {
        for (let i = 0; i < this.sim.bench.length; i++) {
          const card = this.sim.bench[i];
          if (card && card.kind === 'beast_part') {
            const pairSpot = this._findHorizontalPairSpot();
            if (pairSpot) {
              this.sim.placeBenchCard(i, pairSpot.col, pairSpot.row);
              return;
            }
          }
        }
      }

      // 6. If board is crowded, merge two identical base units on board (respecting 1.7x math by only merging when crowded!)
      if (freeCells.length <= 1) {
        if (this._mergeAnyBoardPair()) return;
        // Or recycle excess orphan beast_part on bench so bench isn't jammed
        const orphanBench = this.sim.bench.findIndex((c) => c !== null);
        if (orphanBench >= 0 && this.sim.spirit < this.sim.getSummonCost()) {
          this.sim.recycleFromBench(orphanBench);
          return;
        }
      }

      // 7. Cast Active Talisman when enemies are on road!
      if (this.sim.talismanCd <= 0 && this.sim.enemies.length >= 4) {
        if (this.difficulty !== 'easy' || this.sim.fxRng() < 0.45) {
          const res = this.sim.castActiveTalisman({});
          if (res.ok && res.crossEvent && onCrossEvent) {
            onCrossEvent(res.crossEvent);
          }
        }
      }
    }

    _findBestRockCell() {
      let best = null;
      let bestScore = -1;
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = this.sim.cells[r][c];
          if (!cell.isRoad && !cell.unlocked) {
            const sc = this.sim._adjUnlockedScore(cell);
            if (sc > bestScore) {
              bestScore = sc;
              best = cell;
            }
          }
        }
      }
      return best;
    }

    _findBoardBeastMatchingChar(ch) {
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.sim.cells[r][c].unit;
          if (u && u.type === 'beast') {
            const def = SHZ.BEAST_MAP[u.beastId];
            if (def && def.chars.includes(ch)) return u;
          }
        }
      }
      return null;
    }

    _findPartnerAdjacentSpot(ch) {
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.sim.cells[r][c].unit;
          if (u && u.type === 'beast_part' && this.sim._findMatchingBeast(u.char, ch)) {
            for (const nc of [c - 1, c + 1]) {
              if (nc >= 0 && nc < SHZ.GRID_COLS) {
                const nCell = this.sim.cells[r][nc];
                if (!nCell.isRoad && nCell.unlocked && !nCell.unit && nCell.craterTimer <= 0) {
                  return nCell;
                }
              }
            }
          }
        }
      }
      return null;
    }

    _getAllEmptyUnlockedCells() {
      const list = [];
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = this.sim.cells[r][c];
          if (!cell.isRoad && cell.unlocked && !cell.unit && cell.craterTimer <= 0) list.push(cell);
        }
      }
      return list;
    }

    _findBestOpenCell(isFarm) {
      const list = this._getAllEmptyUnlockedCells();
      if (!list.length) return null;
      list.sort((a, b) => {
        const ra = this._roadProximity(a.col, a.row);
        const rb = this._roadProximity(b.col, b.row);
        return isFarm ? (ra - rb) : (rb - ra);
      });
      return list[0];
    }

    _roadProximity(col, row) {
      let score = 0;
      for (const p of this.sim.map.path) {
        const d = dist(col, row, p[0], p[1]);
        if (d <= 2.2) score += (2.5 - d);
      }
      return score;
    }

    _findHorizontalPairSpot() {
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS - 1; c++) {
          const a = this.sim.cells[r][c];
          const b = this.sim.cells[r][c + 1];
          if (!a.isRoad && !b.isRoad && a.unlocked && b.unlocked && !a.unit && !b.unit && a.craterTimer <= 0 && b.craterTimer <= 0) {
            return a;
          }
        }
      }
      return this._findBestOpenCell(true);
    }

    _findBaseMergeTarget(unitId, star) {
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.sim.cells[r][c].unit;
          if (u && u.type === 'base' && u.unitId === unitId && u.star === star && u.star < SHZ.MAX_STAR) {
            return this.sim.cells[r][c];
          }
        }
      }
      return null;
    }

    _mergeAnyBoardPair() {
      const seen = {};
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.sim.cells[r][c].unit;
          if (u && u.type === 'base' && u.star < SHZ.MAX_STAR) {
            const key = u.unitId + '_' + u.star;
            if (seen[key]) {
              this.sim.moveBoardUnit(c, r, seen[key].col, seen[key].row);
              return true;
            }
            seen[key] = { col: c, row: r };
          }
        }
      }
      return false;
    }
  }

  SHZ.BoardSim = BoardSim;
  SHZ.FairAIPlayer = FairAIPlayer;
})(window);

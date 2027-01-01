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
      this.vfxRng = SHZ.mulberry32(SHZ.hashSeed(setup.seed, 'vfx_' + this.sideTag));

      this.activeTalisman = setup.activePool[0];
      this.passiveTalisman = setup.passivePool[0];
      this.talismanCd = 0;
      this.talismanMaxCd = this.activeTalisman ? this.activeTalisman.cd : 22;

      this.maxHp = 5;
      this.hp = 5;
      this.shields = 1;
      this.spirit = 20; // 开局 20 金币（原有 10 金币的两倍，开局容错更从容）
      this.cardsBought = 0; // 累计已买卡张数（买得越多，后续抽卡价格递增）
      this.kills = 0;
      this.wave = 0;
      this.elapsed = 0;
      this.nextWaveTime = 3.0; // 开局 3 秒即出第一波，节奏更紧凑
      this.waveInterval = 14.5; // 每波间隔由 21 秒缩短为 14.5 秒
      this.spawnQueue = [];
      this.spawnTimer = 0;
      this.dead = false;
      this.clearedAll = false;

      this.bench = [null, null, null, null, null];
      this.cells = [];
      this.enemies = [];
      this.sweepers = [];
      this.strikes = [];     // 从文字出发的武器打击动画队列
      this.projectiles = [];
      this.fx = [];
      this.shakeTimer = 0;
      this.shakeMax = 0.16;
      this.shakeAmp = 0;
      this.opponentBeastIds = new Set();

      this._initGrid();
    }

    applyDraft(activeId, passiveId) {
      const a = SHZ.ACTIVE_TALISMANS.find((t) => t.id === activeId) || this.setup.activePool[0];
      const p = SHZ.PASSIVE_TALISMANS.find((t) => t.id === passiveId) || this.setup.passivePool[0];
      this.activeTalisman = a;
      this.passiveTalisman = p;
      this.talismanMaxCd = this._calcMaxCd(a.cd);
      this.talismanCd = 10;

      if (this.modifier.id === 'lingshu_liuzhuan') {
        this.spirit += 5;
      }
      if (p.id === 'hetu_luoshu') {
        this.spirit += 4;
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
      const batchNum = Math.floor((this.cardsBought || 0) / 5);
      // 抽满5张阶梯递增：13 -> 17 -> 21 -> 27 -> 34 -> 42 -> 51 -> 61 -> 72 -> 84，之后每5张+11（封顶220）
      const steps = [13, 17, 21, 27, 34, 42, 51, 61, 72, 84];
      let cost = batchNum < steps.length ? steps[batchNum] : Math.min(220, 84 + (batchNum - 9) * 11);
      if (this.passiveTalisman && this.passiveTalisman.id === 'hetu_luoshu') {
        cost = Math.max(8, Math.round(cost * 0.8));
      }
      return cost;
    }

    getCardRecycleValue(card) {
      if (!card) return 0;
      if (card.kind === 'beast_part') return 2;
      if (card.kind === 'beast_whole') return 5 + (card.level || 1);
      if (card.kind === 'base') return card.star || 1;
      return 1;
    }

    getBenchRecycleSum() {
      let sum = 0;
      for (const c of this.bench) {
        if (c) sum += this.getCardRecycleValue(c);
      }
      return sum;
    }

    getActualSummonCost(emptyCount) {
      const cnt = typeof emptyCount === 'number' ? emptyCount : this.bench.filter((x) => !x).length;
      const fullCost = this.getSummonCost();
      if (cnt <= 0) {
        return Math.max(4, fullCost - this.getBenchRecycleSum());
      }
      return Math.max(2, Math.ceil((fullCost * cnt) / 5));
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
      const isFullReroll = emptyIndices.length === 0;
      const targetSlots = isFullReroll ? [0, 1, 2, 3, 4] : emptyIndices;
      const actualCost = this.getActualSummonCost(emptyIndices.length);
      if (this.spirit < actualCost) {
        return { ok: false, reason: '金币不够（还差 ' + (actualCost - Math.floor(this.spirit)) + ' 金币）' };
      }
      this.spirit -= actualCost;
      this.cardsBought = (this.cardsBought || 0) + targetSlots.length;

      const chaohuang = this.modifier.id === 'baishou_chaohuang' && this.countBeastsOnBoard() >= 2;
      for (const slotIdx of targetSlots) {
        const card = this.bag.drawOne(chaohuang);
        this.bench[slotIdx] = Object.assign({ uid: NEXT_UID++, popTimer: 0.22 }, card);
      }
      if (!this.isAI) SHZ.sfx.summon();
      return { ok: true, count: targetSlots.length, reroll: isFullReroll };
    }

    recycleFromBench(benchIdx) {
      const card = this.bench[benchIdx];
      if (!card) return 0;
      this.bench[benchIdx] = null;
      const gain = this.getCardRecycleValue(card);
      this.spirit += gain;
      if (!this.isAI) SHZ.sfx.clack();
      return gain;
    }

    recycleFromBoard(col, row) {
      if (col < 0 || col >= SHZ.GRID_COLS || row < 0 || row >= SHZ.GRID_ROWS) return 0;
      const cell = this.cells[row][col];
      if (!cell.unit) return 0;
      const u = this._resolveMasterUnit(cell);
      if (!u) return 0;
      const mc = u.col;
      const mr = u.row;
      let gain = 5;
      if (u.type === 'beast') {
        this._clearBoardUnit(u);
        gain = 5 + u.level;
      } else if (u.type === 'beast_part') {
        this._clearBoardUnit(u);
        gain = 2;
      } else {
        this._clearBoardUnit(u);
        gain = u.star || 1;
      }
      this.spirit += gain;
      this._pushFx({ kind: 'text', col: mc, row: mr, text: '卖掉 +' + gain + '金币', color: '#f7dc6f', ttl: 0.8 });
      if (!this.isAI) SHZ.sfx.clack();
      return gain;
    }

    _clearBoardUnit(master) {
      if (!master) return;
      const c = master.col;
      const r = master.row;
      if (this.cells[r] && this.cells[r][c] && this.cells[r][c].unit && this.cells[r][c].unit.uid === master.uid) {
        this.cells[r][c].unit = null;
      }
      if (master.type === 'beast' && c + 1 < SHZ.GRID_COLS) {
        const rc = this.cells[r][c + 1];
        if (rc && rc.unit && rc.unit.uid === master.uid) {
          rc.unit = null;
        }
      }
    }

    _unitToBenchCard(master) {
      if (!master) return null;
      if (master.type === 'base') {
        return {
          uid: master.uid || NEXT_UID++,
          kind: 'base',
          unitId: master.unitId,
          char: master.char,
          star: master.star || 1,
          polishBonus: master.polishBonus || 0,
          buffRangePerm: master.buffRangePerm || 0
        };
      }
      if (master.type === 'beast_part') {
        return {
          uid: master.uid || NEXT_UID++,
          kind: 'beast_part',
          char: master.char
        };
      }
      if (master.type === 'tool') {
        return {
          uid: master.uid || NEXT_UID++,
          kind: 'tool',
          unitId: 'chisel',
          char: '铲'
        };
      }
      if (master.type === 'beast') {
        const def = SHZ.BEAST_MAP[master.beastId];
        return {
          uid: master.uid || NEXT_UID++,
          kind: 'beast_whole',
          beastId: master.beastId,
          char: def ? def.name : '神兽',
          level: master.level || 1,
          xp: master.xp || 0,
          xpNeed: master.xpNeed || 42,
          divineWeapon: Boolean(master.divineWeapon),
          taotieBonus: master.taotieBonus || 0,
          polishBonus: master.polishBonus || 0,
          buffRangePerm: master.buffRangePerm || 0
        };
      }
      return null;
    }

    _placeCardObjectOntoEmptyCell(card, col, row) {
      const cell = this.cells[row][col];
      if (card.kind === 'base') {
        const u = this._createBaseUnit(card.unitId, card.star || 1, col, row);
        u.polishBonus = card.polishBonus || 0;
        u.buffRangePerm = card.buffRangePerm || 0;
        u.spawnTimer = 0.24;
        cell.unit = u;
        this._pushFx({ kind: 'ring', col, row, color: '#58d68d', radius: 0.56, ttl: 0.24 });
        return { ok: true, action: 'place' };
      }
      if (card.kind === 'beast_part') {
        cell.unit = {
          uid: card.uid || NEXT_UID++,
          type: 'beast_part',
          char: card.char,
          col,
          row,
          sleepPhase: this.fxRng() * 6.28,
          spawnTimer: 0.24
        };
        const fused = this._tryBeastFusionAt(col, row);
        if (!fused) {
          this._pushFx({ kind: 'ring', col, row, color: '#bb8fce', radius: 0.54, ttl: 0.22 });
        }
        return { ok: true, action: fused ? 'beast_fuse' : 'place_part', beast: fused };
      }
      if (card.kind === 'tool') {
        cell.unit = {
          uid: card.uid || NEXT_UID++,
          type: 'tool',
          unitId: 'chisel',
          char: '铲',
          col,
          row,
          spawnTimer: 0.22
        };
        return { ok: true, action: 'place_tool' };
      }
      return { ok: false };
    }

    // 抽卡区内部整理：合并同星卡或交换位置
    moveBenchToBench(fromIdx, toIdx) {
      if (fromIdx === toIdx) return { ok: false };
      if (fromIdx < 0 || fromIdx >= 5 || toIdx < 0 || toIdx >= 5) return { ok: false };
      const cA = this.bench[fromIdx];
      const cB = this.bench[toIdx];
      if (!cA) return { ok: false };

      if (!cB) {
        this.bench[toIdx] = cA;
        this.bench[fromIdx] = null;
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'bench_move' };
      }

      // 同种同星基础兵在抽卡区内直接二合一升星！
      if (cA.kind === 'base' && cB.kind === 'base' && cA.unitId === cB.unitId &&
          (cA.star || 1) === (cB.star || 1) && (cA.star || 1) < SHZ.MAX_STAR) {
        cB.star = (cB.star || 1) + 1;
        this.bench[fromIdx] = null;
        if (!this.isAI) SHZ.sfx.merge();
        return { ok: true, action: 'bench_merge' };
      }

      // 抽卡区里把同名散字喂给已合体神兽卡
      if (cA.kind === 'beast_part' && cB.kind === 'beast_whole') {
        const def = SHZ.BEAST_MAP[cB.beastId];
        if (def && def.chars.includes(cA.char)) {
          const maxLv = SHZ.MAX_BEAST_LEVEL || 10;
          if ((cB.level || 1) >= maxLv) {
            cB.polishBonus = Math.min(0.60, (cB.polishBonus || 0) + 0.12);
          } else {
            cB.level = Math.min(maxLv, (cB.level || 1) + 1);
            cB.xpNeed = Math.round((cB.xpNeed || 60) * 1.38 + 24);
            if (cB.level >= maxLv) cB.xp = cB.xpNeed || 100;
          }
          this.bench[fromIdx] = null;
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'bench_infuse' };
        }
      }

      // 否则直接互换抽卡区位置
      this.bench[toIdx] = cA;
      this.bench[fromIdx] = cB;
      if (!this.isAI) SHZ.sfx.clack();
      return { ok: true, action: 'bench_swap' };
    }

    // 将场上已安放的单位放回抽卡区，或与抽卡区卡牌互换！
    moveBoardToBench(col, row, targetBenchIdx) {
      if (col < 0 || col >= SHZ.GRID_COLS || row < 0 || row >= SHZ.GRID_ROWS) return { ok: false };
      const cell = this.cells[row][col];
      const master = this._resolveMasterUnit(cell);
      if (!master) return { ok: false };

      let bIdx = (typeof targetBenchIdx === 'number' && targetBenchIdx >= 0 && targetBenchIdx < 5)
        ? targetBenchIdx
        : this.bench.findIndex((x) => x === null);

      if (bIdx < 0) {
        return { ok: false, reason: '抽卡区满了，请拖到某张具体卡牌上直接交换' };
      }

      const bCard = this.bench[bIdx];
      const mCol = master.col;
      const mRow = master.row;

      // 1. 目标抽卡槽为空 -> 直接收回抽卡区！
      if (!bCard) {
        this._clearBoardUnit(master);
        this.bench[bIdx] = this._unitToBenchCard(master);
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'return_to_bench' };
      }

      // 2. 场上单字兵拖到抽卡区同种同星卡上 -> 直接合成！
      if (master.type === 'base' && bCard.kind === 'base' &&
          master.unitId === bCard.unitId && master.star === (bCard.star || 1) && master.star < SHZ.MAX_STAR) {
        this._clearBoardUnit(master);
        bCard.star = (bCard.star || 1) + 1;
        if (!this.isAI) SHZ.sfx.merge();
        return { ok: true, action: 'merge_in_bench' };
      }

      // 3. 与抽卡区的卡牌互换！
      if (bCard.kind === 'tool') {
        // 如果抽卡区还有别的空槽，优先把场上单位放进空槽，免得把锤子换上场
        const otherEmpty = this.bench.findIndex((x) => x === null);
        if (otherEmpty >= 0) {
          this._clearBoardUnit(master);
          this.bench[otherEmpty] = this._unitToBenchCard(master);
          if (!this.isAI) SHZ.sfx.clack();
          return { ok: true, action: 'return_to_bench' };
        }
      }

      if (bCard.kind === 'beast_whole') {
        // 抽卡区里是一整只 1x2 神兽，检查场地上能否放下 1x2
        let tc = mCol;
        if (tc >= SHZ.GRID_COLS - 1) tc = SHZ.GRID_COLS - 2;
        const leftC = this.cells[mRow][tc];
        const rightC = this.cells[mRow][tc + 1];
        if (leftC.isRoad || rightC.isRoad || !leftC.unlocked || !rightC.unlocked || leftC.craterTimer > 0 || rightC.craterTimer > 0) {
          return { ok: false, reason: '该位置不够横向两格放神兽' };
        }
        const otherUnit = (tc === mCol) ? this._resolveMasterUnit(rightC) : this._resolveMasterUnit(leftC);
        if (otherUnit && otherUnit.uid !== master.uid) {
          const spareSlot = this.bench.findIndex((x, idx) => x === null && idx !== bIdx);
          if (spareSlot < 0) return { ok: false, reason: '旁边格子有单位且抽卡区无空位收纳' };
          this._clearBoardUnit(otherUnit);
          this.bench[spareSlot] = this._unitToBenchCard(otherUnit);
        }
        this._clearBoardUnit(master);
        this.bench[bIdx] = this._unitToBenchCard(master);
        this._placeWholeBeastFromCard(bCard, tc, mRow);
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'swap_bench_beast' };
      }

      // 常规单格卡 (base / beast_part / tool) 与场上单位（单格或1x2神兽）直接互换！
      this._clearBoardUnit(master);
      this.bench[bIdx] = this._unitToBenchCard(master);
      const placed = this._placeCardObjectOntoEmptyCell(bCard, col >= SHZ.GRID_COLS ? mCol : col, mRow);
      if (!placed.beast && !this.isAI) SHZ.sfx.clack();
      return { ok: true, action: placed.beast ? 'beast_fuse' : 'swap_with_bench', beast: placed.beast };
    }

    _placeWholeBeastFromCard(card, leftCol, row) {
      const def = SHZ.BEAST_MAP[card.beastId];
      const beastUnit = {
        uid: card.uid || NEXT_UID++,
        type: 'beast',
        beastId: card.beastId,
        level: card.level || 1,
        xp: card.xp || 0,
        xpNeed: card.xpNeed || 42,
        atkCount: 0,
        cd: 0.25,
        col: leftCol,
        row,
        taotieBonus: card.taotieBonus || 0,
        divineWeapon: Boolean(card.divineWeapon),
        polishBonus: card.polishBonus || 0,
        buffRangePerm: card.buffRangePerm || 0,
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
      return def;
    }

    // 从抽卡区把卡牌放到场地 (col, row) —— 支持砸石头、放置、合星、左+右拼神兽、吞字升级、以及直接与场地已有单位互换！
    placeBenchCard(benchIdx, col, row) {
      const card = this.bench[benchIdx];
      if (!card) return { ok: false };
      if (col < 0 || col >= SHZ.GRID_COLS || row < 0 || row >= SHZ.GRID_ROWS) return { ok: false };
      const cell = this.cells[row][col];
      if (cell.isRoad) return { ok: false, reason: '路上不能放兵，拖到旁边格子里吧' };

      // 工具「铲子」
      if (card.kind === 'tool' && card.unitId === 'chisel') {
        if (!cell.unlocked) {
          cell.unlocked = true;
          cell.fudi = SHZ.isCellFudi(this.setup.seed, col, row, this.modifier.id);
          this.bench[benchIdx] = null;
          if (this.passiveTalisman && this.passiveTalisman.id === 'kaishan_axe') {
            this.spirit += 3;
            this._pushFx({ kind: 'text', col, row, text: '+3金币', color: '#82e0aa', ttl: 0.9 });
          }
          this._pushFx({ kind: 'rock_burst', col, row, fudi: cell.fudi, seed: this.vfxRng(), ttl: 0.46 });
          this._addShake(2.2, 0.12);
          if (cell.fudi) {
            this._pushFx({ kind: 'text', col, row, text: '挖出金格！', color: '#f1c40f', ttl: 1.2 });
          } else {
            this._pushFx({ kind: 'ring', col, row, color: '#bdc3c7', radius: 0.7, ttl: 0.35 });
          }
          if (!this.isAI) SHZ.sfx.dig();
          return { ok: true, action: 'dig' };
        }
        const targetUnit = this._resolveMasterUnit(cell);
        if (targetUnit && targetUnit.type !== 'beast_part' && targetUnit.type !== 'tool' && !this._hasAnyLockedCells()) {
          targetUnit.polishBonus = (targetUnit.polishBonus || 0) + 0.15;
          this.bench[benchIdx] = null;
          this._pushFx({ kind: 'text', col, row, text: '攻速+15%', color: '#f39c12', ttl: 0.9 });
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'polish' };
        }
        return { ok: false, reason: '把「铲子」拖到深色岩石上即可挖出空位' };
      }

      if (!cell.unlocked) return { ok: false, reason: '这块岩石还没用「铲子」挖开' };
      if (cell.craterTimer > 0) return { ok: false, reason: '地面被Boss震裂中，稍等几秒恢复' };

      // 放置收回到抽卡区的整只 1x2 神兽
      if (card.kind === 'beast_whole') {
        let tc = col;
        if (tc >= SHZ.GRID_COLS - 1) tc = SHZ.GRID_COLS - 2;
        const leftDst = this.cells[row][tc];
        const rightDst = this.cells[row][tc + 1];
        if (leftDst.isRoad || rightDst.isRoad || !leftDst.unlocked || !rightDst.unlocked) {
          return { ok: false, reason: '神兽占横向两格，这里放不下' };
        }
        if (leftDst.craterTimer > 0 || rightDst.craterTimer > 0) {
          return { ok: false, reason: '地面震裂中' };
        }
        const occMasters = [];
        const mL = this._resolveMasterUnit(leftDst);
        const mR = this._resolveMasterUnit(rightDst);
        if (mL) occMasters.push(mL);
        if (mR && (!mL || mR.uid !== mL.uid)) occMasters.push(mR);

        const emptySlots = [benchIdx];
        for (let i = 0; i < 5; i++) {
          if (i !== benchIdx && !this.bench[i]) emptySlots.push(i);
        }
        if (occMasters.length > emptySlots.length) {
          return { ok: false, reason: '目标两格都有单位，抽卡区空位不够交换' };
        }
        this.bench[benchIdx] = null;
        for (let k = 0; k < occMasters.length; k++) {
          this._clearBoardUnit(occMasters[k]);
          this.bench[emptySlots[k]] = this._unitToBenchCard(occMasters[k]);
        }
        this._placeWholeBeastFromCard(card, tc, row);
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'place_beast_whole' };
      }

      const existing = this._resolveMasterUnit(cell);

      // 1. 空格直接安放
      if (!existing) {
        this.bench[benchIdx] = null;
        const res = this._placeCardObjectOntoEmptyCell(card, col, row);
        if (!res.beast && !this.isAI) SHZ.sfx.clack();
        return res;
      }

      // 2. 同种同星单字兵 -> 二合一升星！
      if (card.kind === 'base' && existing.type === 'base' &&
          existing.unitId === card.unitId && existing.star === (card.star || 1)) {
        if (existing.star >= SHZ.MAX_STAR) return { ok: false, reason: '已经是最高6星啦' };
        this.bench[benchIdx] = null;
        this._upgradeBaseUnit(existing);
        return { ok: true, action: 'merge' };
      }

      // 3. 同名散字拖到已觉醒的对应神兽身上 -> 吞字升1级！
      if (card.kind === 'beast_part' && existing.type === 'beast') {
        const bDef = SHZ.BEAST_MAP[existing.beastId];
        if (bDef && bDef.chars.includes(card.char)) {
          this.bench[benchIdx] = null;
          const maxLv = SHZ.MAX_BEAST_LEVEL || 10;
          let tip = '';
          if (existing.level >= maxLv) {
            existing.polishBonus = Math.min(0.60, (existing.polishBonus || 0) + 0.12);
            tip = '满级精炼！攻速+12%';
          } else {
            existing.level = Math.min(maxLv, existing.level + 1);
            existing.xpNeed = Math.round((existing.xpNeed || 60) * 1.38 + 24);
            if (existing.level >= maxLv) existing.xp = existing.xpNeed;
            tip = existing.level >= maxLv ? '吞字满级 Lv.10！' : ('吞字升1级！Lv.' + existing.level);
          }
          existing.atkCount = Math.max(0, bDef.skillEvery - 1);
          this._pushFx({ kind: 'text', col: existing.col + 0.5, row: existing.row, text: tip, color: '#f1c40f', ttl: 1.1 });
          this._pushFx({ kind: 'ring', col: existing.col + 0.5, row: existing.row, color: bDef.accent, radius: 1.3, ttl: 0.45 });
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'infuse' };
        }
      }

      // 4. 其他情况：直接把场上原单位换回抽卡区，新卡放上去！（再也不会被卡住！）
      this._clearBoardUnit(existing);
      this.bench[benchIdx] = this._unitToBenchCard(existing);
      const placed = this._placeCardObjectOntoEmptyCell(card, col, row);
      if (!placed.beast && !this.isAI) SHZ.sfx.clack();
      return { ok: true, action: placed.beast ? 'beast_fuse' : 'swap_with_bench', beast: placed.beast };
    }

    // 在场地内拖动单位从 (c1, r1) 到 (c2, r2)
    moveBoardUnit(c1, r1, c2, r2) {
      if (c1 === c2 && r1 === r2) return { ok: false };
      if (c2 < 0 || c2 >= SHZ.GRID_COLS || r2 < 0 || r2 >= SHZ.GRID_ROWS) return { ok: false };
      const srcCell = this.cells[r1][c1];
      const dstCell = this.cells[r2][c2];
      if (!srcCell.unit) return { ok: false };

      const srcMaster = this._resolveMasterUnit(srcCell);
      if (!srcMaster) return { ok: false };

      // 场上搁置的「铲子」拖到岩石上直接挖开！
      if (srcMaster.type === 'tool' && !dstCell.isRoad && !dstCell.unlocked) {
        this._clearBoardUnit(srcMaster);
        dstCell.unlocked = true;
        dstCell.fudi = SHZ.isCellFudi(this.setup.seed, c2, r2, this.modifier.id);
        this._pushFx({ kind: 'rock_burst', col: c2, row: r2, fudi: dstCell.fudi, seed: this.vfxRng(), ttl: 0.46 });
        this._addShake(2.2, 0.12);
        if (!this.isAI) SHZ.sfx.dig();
        return { ok: true, action: 'dig' };
      }

      if (dstCell.isRoad || !dstCell.unlocked || dstCell.craterTimer > 0) return { ok: false };

      // 移动 1x2 神兽（支持把目标位置的1~2个单格小兵顺手挤回原空位，操作不卡手！）
      if (srcMaster.type === 'beast') {
        const sc = srcMaster.col;
        const sr = srcMaster.row;
        let tc = c2;
        if (tc >= SHZ.GRID_COLS - 1) tc = SHZ.GRID_COLS - 2;
        if (tc === sc && r2 === sr) return { ok: false };

        const leftDst = this.cells[r2][tc];
        const rightDst = this.cells[r2][tc + 1];
        if (leftDst.isRoad || rightDst.isRoad || !leftDst.unlocked || !rightDst.unlocked) return { ok: false };
        if (leftDst.craterTimer > 0 || rightDst.craterTimer > 0) return { ok: false };

        const mL = this._resolveMasterUnit(leftDst);
        const mR = this._resolveMasterUnit(rightDst);
        const blockers = [];
        if (mL && mL.uid !== srcMaster.uid) blockers.push(mL);
        if (mR && mR.uid !== srcMaster.uid && (!mL || mR.uid !== mL.uid)) blockers.push(mR);

        // 如果阻挡者里有另一只 1x2 神兽，当两只神兽不重叠时可直接互换两只 1x2 神兽位置！
        if (blockers.length === 1 && blockers[0].type === 'beast') {
          const otherB = blockers[0];
          const overlapsSelf = (otherB.row === sr) && !(otherB.col + 1 < sc || otherB.col > sc + 1);
          if (!overlapsSelf && otherB.col === tc && otherB.row === r2) {
            this._clearBoardUnit(srcMaster);
            this._clearBoardUnit(otherB);
            this._putBeastAt(srcMaster, tc, r2);
            this._putBeastAt(otherB, sc, sr);
            if (!this.isAI) SHZ.sfx.clack();
            return { ok: true, action: 'swap_beasts' };
          }
          return { ok: false };
        }
        if (blockers.some((b) => b.type === 'beast')) return { ok: false };

        // 先腾空原神兽，再把被占位置的单格兵挪到腾出来的原格子上！
        this._clearBoardUnit(srcMaster);
        for (const blk of blockers) this._clearBoardUnit(blk);
        this._putBeastAt(srcMaster, tc, r2);

        const freedSpots = [];
        for (const fc of [sc, sc + 1]) {
          if (!this.cells[sr][fc].unit) freedSpots.push({ col: fc, row: sr });
        }
        for (let i = 0; i < blockers.length; i++) {
          const blk = blockers[i];
          const spot = freedSpots[i];
          if (spot) {
            blk.col = spot.col;
            blk.row = spot.row;
            this.cells[spot.row][spot.col].unit = blk;
            if (blk.type === 'beast_part') this._tryBeastFusionAt(spot.col, spot.row);
          }
        }
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'move_beast' };
      }

      const dstMaster = this._resolveMasterUnit(dstCell);

      // 同种同星单字兵二合一升星
      if (dstMaster && srcMaster.type === 'base' && dstMaster.type === 'base' &&
          srcMaster.unitId === dstMaster.unitId && srcMaster.star === dstMaster.star && srcMaster.star < SHZ.MAX_STAR) {
        srcCell.unit = null;
        this._upgradeBaseUnit(dstMaster);
        return { ok: true, action: 'merge' };
      }

      // 场上散字喂给已觉醒同名神兽 -> 吞字升1级
      if (dstMaster && srcMaster.type === 'beast_part' && dstMaster.type === 'beast') {
        const bDef = SHZ.BEAST_MAP[dstMaster.beastId];
        if (bDef && bDef.chars.includes(srcMaster.char)) {
          srcCell.unit = null;
          const maxLv = SHZ.MAX_BEAST_LEVEL || 10;
          let tip = '';
          if (dstMaster.level >= maxLv) {
            dstMaster.polishBonus = Math.min(0.60, (dstMaster.polishBonus || 0) + 0.12);
            tip = '满级精炼！攻速+12%';
          } else {
            dstMaster.level = Math.min(maxLv, dstMaster.level + 1);
            dstMaster.xpNeed = Math.round((dstMaster.xpNeed || 60) * 1.38 + 24);
            if (dstMaster.level >= maxLv) dstMaster.xp = dstMaster.xpNeed;
            tip = dstMaster.level >= maxLv ? '吞字满级 Lv.10！' : ('吞字升1级！Lv.' + dstMaster.level);
          }
          dstMaster.atkCount = Math.max(0, bDef.skillEvery - 1);
          this._pushFx({ kind: 'text', col: dstMaster.col + 0.5, row: dstMaster.row, text: tip, color: '#f1c40f', ttl: 1.1 });
          if (!this.isAI) SHZ.sfx.merge();
          return { ok: true, action: 'infuse' };
        }
      }

      // 移到空格
      if (!dstCell.unit) {
        srcCell.unit = null;
        srcMaster.col = c2;
        srcMaster.row = r2;
        if (srcMaster.type === 'base') srcMaster.cd = Math.max(srcMaster.cd, 0.25);
        dstCell.unit = srcMaster;
        if (srcMaster.type === 'beast_part') {
          const fused = this._tryBeastFusionAt(c2, r2);
          if (fused) return { ok: true, action: 'beast_fuse', beast: fused };
        }
        if (!this.isAI) SHZ.sfx.clack();
        return { ok: true, action: 'move' };
      }

      // 两个单格单位直接互换位置！（比如把摆反的「龙」「烛」对调一下立刻变成「烛龙」！）
      if (dstMaster && dstMaster.type !== 'beast') {
        srcCell.unit = dstMaster;
        dstMaster.col = c1;
        dstMaster.row = r1;
        if (dstMaster.type === 'base') dstMaster.cd = Math.max(dstMaster.cd, 0.25);

        dstCell.unit = srcMaster;
        srcMaster.col = c2;
        srcMaster.row = r2;
        if (srcMaster.type === 'base') srcMaster.cd = Math.max(srcMaster.cd, 0.25);

        let fused = null;
        if (srcMaster.type === 'beast_part') fused = this._tryBeastFusionAt(c2, r2);
        if (!fused && dstMaster.type === 'beast_part') fused = this._tryBeastFusionAt(c1, r1);
        if (!fused && !this.isAI) SHZ.sfx.clack();
        return { ok: true, action: fused ? 'beast_fuse' : 'swap', beast: fused };
      }

      return { ok: false };
    }

    _putBeastAt(beastUnit, leftCol, row) {
      beastUnit.col = leftCol;
      beastUnit.row = row;
      beastUnit.cd = Math.max(beastUnit.cd || 0, 0.25);
      beastUnit.spawnTimer = 0.26;
      this.cells[row][leftCol].unit = beastUnit;
      this.cells[row][leftCol + 1].unit = {
        uid: beastUnit.uid,
        type: 'beast_right',
        masterCol: leftCol,
        masterRow: row,
        ref: beastUnit
      };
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
        cd: 0.20 + this.fxRng() * 0.20,
        animTimer: 0,
        aimAngle: 0,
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
      unit.spawnTimer = 0.28;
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
        text: unit.char + ' 升至' + unit.star + '星!',
        color: '#f9e79f',
        ttl: 0.85
      });
      if (!this.isAI) SHZ.sfx.merge();
    }

    // 严格按照从左到右汉字顺序（左格 chars[0] + 右格 chars[1]，如左「烛」右「龙」）唤醒神兽！
    _tryBeastFusionAt(col, row) {
      const centerCell = this.cells[row][col];
      if (!centerCell.unit || centerCell.unit.type !== 'beast_part') return null;

      const candidates = [];
      if (col - 1 >= 0) {
        const leftCell = this.cells[row][col - 1];
        if (!leftCell.isRoad && leftCell.unlocked && leftCell.unit && leftCell.unit.type === 'beast_part') {
          candidates.push({ leftCol: col - 1, cLeft: leftCell.unit.char, cRight: centerCell.unit.char });
        }
      }
      if (col + 1 < SHZ.GRID_COLS) {
        const rightCell = this.cells[row][col + 1];
        if (!rightCell.isRoad && rightCell.unlocked && rightCell.unit && rightCell.unit.type === 'beast_part') {
          candidates.push({ leftCol: col, cLeft: centerCell.unit.char, cRight: rightCell.unit.char });
        }
      }

      for (const cand of candidates) {
        const matched = this._findMatchingBeastOrdered(cand.cLeft, cand.cRight);
        if (matched) {
          return this._awakenBeast(matched, cand.leftCol, row);
        }
      }
      return null;
    }

    _findMatchingBeastOrdered(leftChar, rightChar) {
      if (leftChar === rightChar) return null;
      for (const b of SHZ.BEASTS) {
        if (b.chars[0] === leftChar && b.chars[1] === rightChar) {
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
        xpNeed: 60,
        atkCount: 0,
        cd: 0.18,
        animTimer: 0.32,
        aimAngle: 0,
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

      this._putBeastAt(beastUnit, leftCol, row);
      beastUnit.spawnTimer = 0.34;
      this._addShake(beastDef.rarity === 'gold' ? 3.2 : 2.4, 0.16);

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
        row: row - 0.25,
        text: '✨ 唤醒【' + beastDef.name + '】！',
        color: beastDef.rarity === 'gold' ? '#ffd700' : '#e8daef',
        ttl: 1.4
      });
      if (!this.isAI) SHZ.sfx.beastAwaken(beastDef.rarity === 'gold');
      return beastDef;
    }

    // 主动技能释放
    castActiveTalisman(targetInfo) {
      if (this.dead || !this.activeTalisman || this.talismanCd > 0) {
        return { ok: false, reason: '技能还在冷却中' };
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
        this.sweepers.push({
          uid: NEXT_UID++,
          char: '卫',
          pathProgress: this.map.path.length - 1,
          speed: 3.5,
          dmg: 70 + this.wave * 28
        });
        this._pushFx({
          kind: 'text',
          col: this.map.path[this.map.path.length - 1][0],
          row: this.map.path[this.map.path.length - 1][1],
          text: '守卫出发清怪！',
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
          return { ok: false, reason: '场上还没有远程单位（弓箭/朱雀/麒麟/大鹏/九尾/年兽）' };
        }
        this.talismanCd = this.talismanMaxCd;
        targetUnit.buffRangeTimer = 8.0;
        targetUnit.buffSpdTimer = Math.max(targetUnit.buffSpdTimer || 0, 8.0);
        targetUnit.buffRangePerm = Math.min(0.8, (targetUnit.buffRangePerm || 0) + 0.20);
        const cx = targetUnit.type === 'beast' ? targetUnit.col + 0.5 : targetUnit.col;
        this._pushFx({ kind: 'text', col: cx, row: targetUnit.row, text: '射程翻倍！', color: '#f39c12', ttl: 1.2 });
        this._pushFx({ kind: 'ring', col: cx, row: targetUnit.row, color: '#f39c12', radius: 1.3, ttl: 0.5 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      if (tal.id === 'shennong_cauldron') {
        this.talismanCd = this.talismanMaxCd;
        this.spirit += 12;
        const emptyIdx = this.bench.findIndex((x) => x === null);
        if (emptyIdx >= 0) {
          this.bench[emptyIdx] = { uid: NEXT_UID++, kind: 'tool', unitId: 'chisel', char: '铲' };
        }
        this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '+12金币！', color: '#82e0aa', ttl: 1.2 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      if (tal.id === 'nuwa_stone') {
        this.talismanCd = this.talismanMaxCd;
        this.hp = Math.min(this.maxHp + 1, this.hp + 1);
        const endIdx = this.map.path.length - 1;
        for (const e of this.enemies) {
          if (e.progress >= endIdx - 4.5) {
            e.progress = Math.max(0, e.progress - 2.6);
            e.stunTimer = Math.max(e.stunTimer, 1.2);
          }
        }
        const treePos = this.map.path[endIdx];
        this._pushFx({ kind: 'ring', col: treePos[0], row: treePos[1], color: '#58d68d', radius: 1.8, ttl: 0.6 });
        this._pushFx({ kind: 'text', col: treePos[0], row: treePos[1], text: '基地回血 ❤+1', color: '#58d68d', ttl: 1.2 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      if (tal.id === 'fenghuo_mat') {
        this.talismanCd = this.talismanMaxCd;
        for (let r = 0; r < SHZ.GRID_ROWS; r++) {
          for (let c = 0; c < SHZ.GRID_COLS; c++) {
            const u = this.cells[r][c].unit;
            if (u && (u.type === 'base' || u.type === 'beast')) {
              u.buffSpdTimer = Math.max(u.buffSpdTimer || 0, 6.0);
            }
          }
        }
        this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '全军攻速狂暴！', color: '#ff7675', ttl: 1.2 });
        if (!this.isAI) SHZ.sfx.talisman();
        return { ok: true };
      }

      return { ok: false };
    }

    applyIncomingCrossEvent(ev) {
      if (!ev || this.dead) return;
      if (ev.kind === 'kunlun_freeze') {
        let target = null;
        if (typeof ev.targetCol === 'number' && typeof ev.targetRow === 'number') {
          const cell = this.cells[ev.targetRow] && this.cells[ev.targetRow][ev.targetCol];
          target = this._resolveMasterUnit(cell);
        }
        if (!target || (target.type !== 'beast' && target.type !== 'base')) {
          target = this._findStrongestUnit();
        }
        if (target) {
          target.freezeTimer = Math.max(target.freezeTimer || 0, ev.duration || 3.5);
          const cx = target.type === 'beast' ? target.col + 0.5 : target.col;
          this._pushFx({ kind: 'ring', col: cx, row: target.row, color: '#85c1e9', radius: 1.3, ttl: 0.6 });
          this._pushFx({ kind: 'text', col: cx, row: target.row, text: '被对手冰冻3.5秒！', color: '#85c1e9', ttl: 1.4 });
        }
      } else if (ev.kind === 'yaofan_rhino') {
        const w = ev.wave || Math.max(1, this.wave);
        const baseHp = Math.round(this._waveBaseHp(w) * 2.4);
        this.enemies.push({
          uid: NEXT_UID++,
          char: '犀',
          isElite: true,
          isBoss: false,
          hp: baseHp,
          maxHp: baseHp,
          speed: 0.82,
          armor: 0.10,
          progress: 0,
          stunTimer: 0,
          slowTimer: 0,
          slowPct: 0,
          burnTimer: 0,
          burnDps: 0,
          vulnTimer: 0,
          reward: 6,
          color: '#d35400'
        });
        const p0 = this.map.path[0];
        this._pushFx({ kind: 'text', col: p0[0], row: p0[1], text: '对手派来犀牛怪！', color: '#e67e22', ttl: 1.4 });
      } else if (ev.kind === 'swap_talisman') {
        const found = SHZ.ACTIVE_TALISMANS.find((t) => t.id === ev.newActiveId);
        if (found) {
          this.activeTalisman = found;
          this.talismanMaxCd = this._calcMaxCd(found.cd);
          this.talismanCd = Math.max(0, this.talismanCd * 0.5);
          this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '技能互换！拿到【' + found.name + '】', color: '#bb8fce', ttl: 1.5 });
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

    // 与 10~100 普通武器、50~200 神兽伤害精确匹配的怪物血量曲线（前期小怪能走出门，后期Boss不虚胖）
    _waveBaseHp(w) {
      // 1~14波平稳过渡；15~24波血量涨幅提升约50%；25波以后血量涨幅提升约100%
      const curve = [0, 95, 108, 122, 136, 152, 168, 185, 204, 224, 245, 268, 292, 318, 345];
      if (w <= 0) return 95;
      if (w < curve.length) return curve[w];
      if (w <= 24) {
        return Math.round(345 * Math.pow(1.115, w - 14));
      }
      const w24 = 345 * Math.pow(1.115, 10);
      return Math.round(w24 * Math.pow(1.135, w - 24));
    }

    _startNextWave() {
      this.wave += 1;
      const w = this.wave;
      const baseHp = this._waveBaseHp(w);
      // 控制每波小兵精兵数量（上限14只），避免后期刷二十多只脆皮小兵送钱堆金币
      const count = w === 1 ? 6 : (w === 2 ? 7 : Math.min(14, 6 + Math.floor(w * 0.72)));
      const mobChars = this.map.mobChars;

      for (let i = 0; i < count; i++) {
        const ch = mobChars[(w + i) % mobChars.length];
        const isFast = ch === '虾' || ch === '魅' || ch === '鬼';
        const isTank = ch === '蟹' || ch === '魉' || ch === '卒';
        // 前期小怪慢步推进（0.48格/秒起步，给足摆阵反应时间），后期温和加快到 0.96 格/秒
        const baseSpd = Math.min(0.96, 0.48 + (w - 1) * 0.032);
        this.spawnQueue.push({
          char: ch,
          isBoss: false,
          hp: Math.round(baseHp * (isTank ? 1.18 : (isFast ? 0.90 : 1.0))),
          speed: isFast ? baseSpd * 1.12 : (isTank ? baseSpd * 0.86 : baseSpd),
          armor: (w >= 6 && isTank) ? 0.05 : 0,
          reward: 1,
          color: '#1b1f24'
        });
      }

      if (w % 4 === 0) {
        const bossDef = SHZ.BOSSES[(Math.floor(w / 4) - 1) % SHZ.BOSSES.length];
        const bhp = Math.round(baseHp * bossDef.hpMult);
        this.spawnQueue.push({
          char: bossDef.char,
          bossId: bossDef.id,
          bossName: bossDef.name,
          isBoss: true,
          hp: bhp,
          speed: Math.min(0.76, bossDef.speed * (0.85 + w * 0.012)),
          armor: 0.06,
          reward: 8,
          color: bossDef.color,
          skillCd: 6.5
        });
        this._pushFx({
          kind: 'banner',
          text: '⚠ Boss登场：' + bossDef.name,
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
      if (this.shakeTimer > 0) {
        this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      }
      for (let i = 0; i < this.bench.length; i++) {
        if (this.bench[i] && this.bench[i].popTimer > 0) {
          this.bench[i].popTimer = Math.max(0, this.bench[i].popTimer - dt);
        }
      }

      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          if (this.cells[r][c].craterTimer > 0) {
            this.cells[r][c].craterTimer = Math.max(0, this.cells[r][c].craterTimer - dt);
          }
          const cu = this.cells[r][c].unit;
          if (cu && cu.spawnTimer > 0) {
            cu.spawnTimer = Math.max(0, cu.spawnTimer - dt);
          }
        }
      }

      const maxWaves = this.setup.endless ? 9999 : 16;
      if (this.elapsed >= this.nextWaveTime && this.wave < maxWaves) {
        const newWave = this._startNextWave();
        events.push({ type: 'wave_start', wave: newWave });
      }

      if (!this.setup.endless && this.wave >= 16 && this.spawnQueue.length === 0 && this.enemies.length === 0 && !this.clearedAll) {
        this.clearedAll = true;
        events.push({ type: 'victory_clear', wave: this.wave });
      }

      if (this.spawnQueue.length > 0) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          const spec = this.spawnQueue.shift();
          this.spawnTimer = spec.isBoss ? 0.85 : Math.max(0.28, 0.50 - this.wave * 0.014);
          this.enemies.push({
            uid: NEXT_UID++,
            char: spec.char,
            bossId: spec.bossId || null,
            bossName: spec.bossName || null,
            isBoss: Boolean(spec.isBoss),
            isElite: false,
            hp: spec.hp,
            lagHp: spec.hp,
            maxHp: spec.hp,
            speed: spec.speed,
            armor: spec.armor || 0,
            shieldTimer: 0,
            skillCd: spec.skillCd || 6.5,
            progress: 0,
            stunTimer: 0,
            slowTimer: 0,
            slowPct: 0,
            burnTimer: 0,
            burnDps: 0,
            vulnTimer: 0,
            hitTimer: 0,
            hitAngle: 0,
            reward: spec.reward,
            color: spec.color
          });
        }
      }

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
        if (e.hitTimer > 0) e.hitTimer = Math.max(0, e.hitTimer - dt);
        if (typeof e.lagHp === 'number' && e.lagHp > e.hp) {
          e.lagHp = Math.max(e.hp, e.lagHp - Math.max(e.maxHp * 0.85, (e.lagHp - e.hp) * 6.5) * dt);
        } else {
          e.lagHp = e.hp;
        }

        if (e.isBoss) {
          if (e.bossId === 'hundun') {
            e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.003 * dt);
          }
          e.skillCd -= dt;
          if (e.skillCd <= 0) {
            e.skillCd = 7.0;
            this._triggerBossSkill(e);
          }
        }

        if (e.stunTimer > 0 && e.progress >= 1.0) {
          e.stunTimer = Math.max(0, e.stunTimer - dt);
        } else {
          if (e.stunTimer > 0) e.stunTimer = Math.max(0, e.stunTimer - dt);
          const gateBoost = e.progress < 1.0 ? 1.10 : 1.0;
          const spdMult = (e.slowTimer > 0 && e.progress >= 1.0) ? (1 - e.slowPct) : 1.0;
          e.progress += e.speed * gateBoost * spdMult * dt;
        }

        if (e.progress >= maxPathIdx) {
          if (this.shields > 0) {
            this.shields -= 1;
            const pushDist = (this.passiveTalisman && this.passiveTalisman.id === 'bixie_wood') ? 4.5 : 3.2;
            for (const other of this.enemies) {
              if (other.progress >= maxPathIdx - 5.5) {
                other.progress = Math.max(0, other.progress - pushDist);
                other.stunTimer = Math.max(other.stunTimer, 1.5);
                this._damageEnemy(other, other.maxHp * 0.22, null, true);
              }
            }
            const tp = this.map.path[maxPathIdx];
            this._pushFx({ kind: 'ring', col: tp[0], row: tp[1], color: '#f1c40f', radius: 2.2, ttl: 0.7 });
            this._pushFx({ kind: 'text', col: tp[0], row: tp[1], text: '🛡免伤盾触发！震退群怪', color: '#f1c40f', ttl: 1.5 });
            this._addShake(3.4, 0.18);
            if (!this.isAI) SHZ.sfx.talisman();
          } else {
            const dmg = e.isBoss ? 2 : 1;
            this.hp = Math.max(0, this.hp - dmg);
            this.enemies.splice(i, 1);
            const tp = this.map.path[maxPathIdx];
            this._pushFx({ kind: 'text', col: tp[0], row: tp[1], text: '漏怪 -' + dmg + '❤', color: '#e74c3c', ttl: 1.2 });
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

      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const cell = this.cells[r][c];
          const u = cell.unit;
          if (!u || u.type === 'beast_right' || u.type === 'beast_part' || u.type === 'tool') continue;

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
          if (u.buffSpdTimer > 0) spdMult += 0.55;
          if (u.frenzyTimer > 0) spdMult += 0.45;
          if (u.slowTimer > 0) spdMult *= 0.68;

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

      // 更新从文字发出的打击动画队列
      for (let i = this.strikes.length - 1; i >= 0; i--) {
        const st = this.strikes[i];
        st.t += dt / st.dur;
        if (st.t >= 1) this.strikes.splice(i, 1);
      }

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

    _pushStrike(st) {
      if (this.strikes.length > 36) this.strikes.shift();
      st.t = 0;
      this.strikes.push(st);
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
          u.slowTimer = 3.5;
          const cx = u.type === 'beast' ? u.col + 0.5 : u.col;
          this._pushFx({ kind: 'text', col: cx, row: u.row, text: '中毒减速', color: '#2ecc71', ttl: 0.9 });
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
          pick.craterTimer = 6.0;
          this._pushFx({ kind: 'text', col: pick.col, row: pick.row, text: '巨斧裂地！', color: '#e74c3c', ttl: 1.1 });
        }
      } else if (boss.bossId === 'jiuying') {
        boss.shieldTimer = 2.4;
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

      // 种田产钱：从「耕」字挥出小锄头并蹦出金币
      if (u.unitId === 'farm') {
        let interval = def.interval;
        if (this.passiveTalisman && this.passiveTalisman.id === 'jubao_basin') interval /= 1.35;
        u.cd = interval;
        const gain = SHZ.getFarmYield ? SHZ.getFarmYield(u.star) : Math.max(1, Math.round(def.yieldAmt * starMult));
        this.spirit += gain;
        u.animTimer = 0.36;
        this._pushStrike({ kind: 'hoe_dig', ox: u.col, oy: u.row, dur: 0.42 });
        this._pushFx({ kind: 'text', col: u.col, row: u.row - 0.18, text: '+' + gain + '🪙', color: '#f9e79f', ttl: 0.8 });
        return;
      }

      let range = def.range * (1 + (u.buffRangePerm || 0));
      if (u.buffRangeTimer > 0) range *= 2.0;

      const target = this._findTargetInRange(u.col, u.row, range, false);
      if (!target) {
        u.cd = 0.10;
        return;
      }

      u.cd = def.interval;
      u.animTimer = 0.28;
      const tPos = this.getEnemyPos(target);
      const ang = Math.atan2(tPos.y - u.row, tPos.x - u.col);
      u.aimAngle = ang;

      let dmg = def.atk * starMult * (1 + dmgAura);
      if (this.passiveTalisman && this.passiveTalisman.id === 'xingtian_drum') dmg *= 1.30;

      if (def.stroke === 'slash') {
        // 「刃」大刀：以自身为圆心挥刀旋斩一圈，射程内所有怪物同受高额群伤！
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          if (dist(u.col, u.row, ep.x, ep.y) <= range) {
            this._damageEnemy(e, dmg, null, true, isFudi, Math.atan2(ep.y - u.row, ep.x - u.col), '#ff6b6b', false);
          }
        }
        if (!this.isAI) SHZ.sfx.hit('blade');
        this._pushStrike({
          kind: 'blade_spin',
          ox: u.col,
          oy: u.row,
          radius: range,
          angle: ang,
          color: '#e74c3c',
          dur: 0.32
        });
      } else if (def.stroke === 'pierce') {
        // 「矛」：从字格本身猛刺出一杆红缨长矛贯穿直线怪物！
        const reach = Math.min(range + 0.45, Math.max(1.3, dist(u.col, u.row, tPos.x, tPos.y) + 0.85));
        this._linePierceAttack(u.col, u.row, tPos.x, tPos.y, reach, def.pierce, dmg, null, null, false, '#5dade2');
        if (!this.isAI) SHZ.sfx.hit('spear');
        this._pushStrike({
          kind: 'spear_thrust',
          ox: u.col,
          oy: u.row,
          angle: ang,
          reach,
          color: '#5dade2',
          dur: 0.26
        });
      } else if (def.stroke === 'arrow') {
        // 「弦」：字格上弯弓满月，射出一支带尾羽的利箭直插怪物！
        this._damageEnemy(target, dmg, null, true, isFudi, ang, '#f39c12', false);
        if (!this.isAI) SHZ.sfx.hit('bow');
        this._pushStrike({
          kind: 'bow_shot',
          ox: u.col,
          oy: u.row,
          tx: tPos.x,
          ty: tPos.y,
          angle: ang,
          color: '#e67e22',
          dur: 0.20
        });
      } else if (def.stroke === 'stomp') {
        // 「兽」：从「兽」字飞扑出一只巨型金色兽爪砸向目标地段，震裂地面！
        if (!this.isAI) SHZ.sfx.hit('heavy');
        this._pushStrike({
          kind: 'beast_pounce',
          ox: u.col,
          oy: u.row,
          tx: tPos.x,
          ty: tPos.y,
          aoe: def.aoe,
          color: '#f39c12',
          dur: 0.32
        });
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          if (dist(tPos.x, tPos.y, ep.x, ep.y) <= def.aoe) {
            this._damageEnemy(e, dmg, null, true, isFudi, ang, '#f39c12', false);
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
        u.cd = 0.10;
        return;
      }

      u.cd = def.interval;
      u.animTimer = 0.30;
      const tPos = this.getEnemyPos(target);
      u.aimAngle = Math.atan2(tPos.y - cy, tPos.x - cx);

      const perLv = (this.passiveTalisman && this.passiveTalisman.id === 'shanhai_scroll') ? 0.33 : 0.28;
      const lvScale = 1 + (u.level - 1) * perLv;
      let dmg = def.atk * lvScale * (1 + dmgAura + (u.taotieBonus || 0));
      if (u.divineWeapon) dmg *= 1.35;

      if (this.modifier.id === 'longmai_tongyuan' && (def.family === 'dragon' || def.family === 'fiend')) {
        dmg *= 2.0;
      }
      if (this.modifier.id === 'shuangshou_zhengfeng' && this.opponentBeastIds.has(u.beastId)) {
        dmg *= 1.65;
      }

      u.atkCount += 1;
      const skillEvery = Math.max(2, def.skillEvery - (u.divineWeapon ? 1 : 0));
      const isUltimate = u.atkCount >= skillEvery;
      if (isUltimate) u.atkCount = 0;

      this._executeBeastStrike(u, def, cx, cy, target, tPos, range, dmg, isUltimate, isFudi, 1.0);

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
              this._pushFx({ kind: 'text', col: cx, row: cy - 0.35, text: '大招连发！', color: '#ffd700', ttl: 0.7 });
              this._executeBeastStrike(u, def, cx, cy, echoTarget, ep, range + 0.5, dmg * 0.65, true, isFudi, 0.65);
            }
          }
        });
      }
    }

    _executeBeastStrike(u, def, cx, cy, target, tPos, range, dmg, isUltimate, isFudi, scale) {
      const ang = Math.atan2(tPos.y - cy, tPos.x - cx);
      if (isUltimate && !this.isAI && scale >= 1.0) {
        SHZ.sfx.skill();
        this._addShake(2.5, 0.14);
        this._pushFx({ kind: 'text', col: cx, row: cy - 0.28, text: '🔥' + def.skillName + '！', color: def.accent, ttl: 0.85 });
      } else if (!this.isAI) {
        SHZ.sfx.hit(def.id === 'qilin' ? 'thunder' : (def.id === 'baihu' || def.id === 'taotie' ? 'heavy' : 'blade'));
      }

      if (def.id === 'fenghuang') {
        const mult = isUltimate ? 2.4 : 1.0;
        const reach = isUltimate ? range + 1.1 : Math.min(range + 0.4, dist(cx, cy, tPos.x, tPos.y) + 1.0);
        const hits = this._linePierceAttack(cx, cy, tPos.x, tPos.y, reach, isUltimate ? 9 : 4, dmg * mult, u, null, isFudi);
        this._pushStrike({ kind: 'dragon_breath', ox: cx, oy: cy, angle: ang, reach, color: '#ff793f', ult: isUltimate, dur: isUltimate ? 0.36 : 0.25 });
        if (isUltimate) {
          for (const h of hits) h.stunTimer = Math.max(h.stunTimer, 0.9);
        }
      } else if (def.id === 'zhuque') {
        this._pushStrike({ kind: 'fire_feather', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, angle: ang, color: '#ff5252', dur: 0.18 });
        this._damageEnemy(target, dmg, u, true, isFudi);
        if (isUltimate) {
          const targets = this.enemies.slice(0, 4);
          for (const mt of targets) {
            const mp = this.getEnemyPos(mt);
            this._pushStrike({ kind: 'fire_feather', ox: cx, oy: cy, tx: mp.x, ty: mp.y, angle: Math.atan2(mp.y - cy, mp.x - cx), color: '#ff793f', ult: true, dur: 0.28 });
            this._pushFx({ kind: 'ring', col: mp.x, row: mp.y, color: '#ff4757', radius: 1.1, ttl: 0.38 });
            for (const near of this.enemies) {
              const np = this.getEnemyPos(near);
              if (dist(mp.x, mp.y, np.x, np.y) <= 1.1) {
                this._damageEnemy(near, dmg * 1.45, u, true, isFudi);
                near.burnTimer = 3.0;
                near.burnDps = dmg * 0.32;
              }
            }
          }
        }
      } else if (def.id === 'baihu') {
        const rad = isUltimate ? 1.55 : 0.95;
        this._pushStrike({ kind: 'tiger_claw', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, angle: ang, ult: isUltimate, color: '#feca57', dur: 0.28 });
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          if (dist(tPos.x, tPos.y, ep.x, ep.y) <= rad) {
            this._damageEnemy(e, dmg * (isUltimate ? 2.6 : 1.0), u, true, isFudi);
            if (isUltimate) e.vulnTimer = Math.max(e.vulnTimer, 4.0);
          }
        }
      } else if (def.id === 'dapeng') {
        this._pushStrike({ kind: 'wind_gale', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, angle: ang, ult: isUltimate, color: '#5dade2', dur: isUltimate ? 0.34 : 0.22 });
        this._damageEnemy(target, dmg, u, true, isFudi);
        if (isUltimate) {
          this._pushFx({ kind: 'ring', col: tPos.x, row: tPos.y, color: '#5dade2', radius: 1.65, ttl: 0.45 });
          for (const e of this.enemies) {
            const ep = this.getEnemyPos(e);
            if (dist(tPos.x, tPos.y, ep.x, ep.y) <= 1.65) {
              this._damageEnemy(e, dmg * 1.5, u, true, isFudi);
              if (e.progress > 2.2) e.progress = Math.max(2.0, e.progress - (e.isBoss ? 0.45 : 0.95));
            }
          }
        }
      } else if (def.id === 'qilin') {
        this._pushStrike({ kind: 'thunder_arc', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, color: '#f7dc6f', dur: 0.22 });
        this._damageEnemy(target, dmg, u, true, isFudi);
        if (isUltimate) {
          const picks = this.enemies.slice(0, 5);
          for (const pe of picks) {
            const pp = this.getEnemyPos(pe);
            this._pushStrike({ kind: 'thunder_arc', ox: cx, oy: cy, tx: pp.x, ty: pp.y, color: '#ffeaa7', ult: true, dur: 0.30 });
            this._damageEnemy(pe, dmg * 1.85, u, true, isFudi);
            pe.stunTimer = Math.max(pe.stunTimer, 0.35);
          }
        }
      } else if (def.id === 'xuanwu') {
        const rad = isUltimate ? 2.3 : 1.15;
        // 从玄武自身向外扩散寒冰波纹（普通攻击从玄武发射冰锥砸向目标并爆开）
        if (isUltimate) {
          this._pushFx({ kind: 'ring', col: cx, row: cy, color: '#48c9b0', radius: rad, ttl: 0.52 });
        } else {
          this._pushStrike({ kind: 'beast_pounce', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, aoe: rad, color: '#48c9b0', dur: 0.26 });
        }
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          const refX = isUltimate ? cx : tPos.x;
          const refY = isUltimate ? cy : tPos.y;
          if (dist(refX, refY, ep.x, ep.y) <= rad) {
            this._damageEnemy(e, dmg * (isUltimate ? 1.8 : 1.0), u, true, isFudi);
            if (isUltimate) e.stunTimer = Math.max(e.stunTimer, e.isBoss ? 0.75 : 1.4);
            e.slowTimer = Math.max(e.slowTimer, 2.0);
            e.slowPct = Math.max(e.slowPct, 0.30);
          }
        }
      } else if (def.id === 'taotie') {
        const rad = isUltimate ? 1.55 : 1.15;
        this._pushStrike({ kind: 'fang_bite', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, angle: ang, color: '#bb8fce', ult: isUltimate, dur: 0.28 });
        for (const e of this.enemies) {
          const ep = this.getEnemyPos(e);
          if (dist(tPos.x, tPos.y, ep.x, ep.y) <= rad) {
            if (!e.isBoss && e.hp / e.maxHp <= 0.18) {
              this._damageEnemy(e, e.hp + 999, u, true, isFudi);
              u.taotieBonus = Math.min(0.65, (u.taotieBonus || 0) + 0.03);
              this._pushFx({ kind: 'text', col: cx, row: cy - 0.2, text: '吞掉涨攻！', color: '#d2b4de', ttl: 0.65 });
            } else {
              this._damageEnemy(e, dmg * (isUltimate ? 2.1 : 1.0), u, true, isFudi);
            }
          }
        }
      } else if (def.id === 'pixiu') {
        const reach = Math.min(range + 0.5, dist(cx, cy, tPos.x, tPos.y) + 0.9);
        this._linePierceAttack(cx, cy, tPos.x, tPos.y, reach, isUltimate ? 4 : 2, dmg * (isUltimate ? 1.9 : 1.0), u, null, isFudi);
        this._pushStrike({ kind: 'spear_thrust', ox: cx, oy: cy, angle: ang, reach, color: '#f7dc6f', dur: 0.24 });
        if (isUltimate || this.fxRng() < 0.18) {
          const bonus = isUltimate ? 3 : 1;
          this.spirit += bonus;
          this._pushFx({ kind: 'text', col: cx, row: cy - 0.18, text: '+' + bonus + '🪙', color: '#f7dc6f', ttl: 0.8 });
        }
      } else if (def.id === 'jiaolong') {
        const reach = Math.min(range + 0.7, dist(cx, cy, tPos.x, tPos.y) + 1.1);
        const hits = this._linePierceAttack(cx, cy, tPos.x, tPos.y, reach, 4, dmg * (isUltimate ? 2.0 : 1.0), u, null, isFudi);
        this._pushStrike({ kind: 'dragon_breath', ox: cx, oy: cy, angle: ang, reach, color: '#5dade2', ult: isUltimate, dur: 0.28 });
        if (isUltimate) {
          for (const h of hits) {
            if (h.progress > 2.2) h.progress = Math.max(2.0, h.progress - (h.isBoss ? 0.22 : 0.50));
            h.slowTimer = Math.max(h.slowTimer, 2.2);
            h.slowPct = Math.max(h.slowPct, 0.35);
          }
        }
      } else if (def.id === 'qinglong') {
        const strikes = isUltimate ? 3 : 1;
        for (let s = 0; s < strikes; s++) {
          this._damageEnemy(target, dmg, u, true, isFudi);
        }
        this._pushStrike({ kind: 'blade_cleave', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, angle: ang, color: '#82e0aa', ult: isUltimate, dur: 0.24 });
      } else if (def.id === 'nianshou') {
        const bounces = isUltimate ? 5 : 3;
        let curX = cx;
        let curY = cy;
        const visited = new Set();
        let curTarget = target;
        for (let b = 0; b < bounces && curTarget; b++) {
          visited.add(curTarget.uid);
          const cp = this.getEnemyPos(curTarget);
          this._pushStrike({ kind: 'fire_feather', ox: curX, oy: curY, tx: cp.x, ty: cp.y, angle: Math.atan2(cp.y - curY, cp.x - curX), color: '#f8c471', dur: 0.20 });
          this._damageEnemy(curTarget, dmg * (isUltimate ? 1.35 : Math.pow(0.88, b)), u, true, isFudi);
          curX = cp.x;
          curY = cp.y;
          curTarget = this.enemies.find((e) => e.hp > 0 && !visited.has(e.uid) && dist(curX, curY, this.getEnemyPos(e).x, this.getEnemyPos(e).y) <= 2.5);
        }
      } else if (def.id === 'jiuwei') {
        this._pushStrike({ kind: 'fire_feather', ox: cx, oy: cy, tx: tPos.x, ty: tPos.y, angle: ang, color: '#f5b7b1', ult: isUltimate, dur: 0.22 });
        const pctBonus = Math.min(dmg * 2.2, target.hp * 0.04);
        let total = dmg + pctBonus;
        if (isUltimate) {
          total *= 2.1;
          if (!target.isBoss && target.hp / target.maxHp < 0.25) total += target.hp;
        }
        this._damageEnemy(target, total, u, true, isFudi);
      }
    }

    _linePierceAttack(x1, y1, tx, ty, maxLen, maxTargets, dmg, beastUnit, beamColor, isFudi, sparkColor) {
      const ang = Math.atan2(ty - y1, tx - x1);
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      if (beamColor) {
        this.projectiles.push({ x1, y1, x2: x1 + dx * maxLen, y2: y1 + dy * maxLen, color: beamColor, beam: true, t: 0, dur: 0.18 });
      }

      const hits = [];
      for (const e of this.enemies) {
        if (hits.length >= maxTargets) break;
        const ep = this.getEnemyPos(e);
        const vx = ep.x - x1;
        const vy = ep.y - y1;
        const proj = vx * dx + vy * dy;
        if (proj >= -0.2 && proj <= maxLen) {
          const perp = Math.abs(vx * dy - vy * dx);
          if (perp <= 0.62) {
            this._damageEnemy(e, dmg, beastUnit, true, isFudi, ang, sparkColor || (beastUnit ? SHZ.BEAST_MAP[beastUnit.beastId].accent : '#5dade2'), false);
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

    _damageEnemy(e, rawDmg, sourceBeast, showPop, isFudi, hitAng, sparkColor, isCrit) {
      if (e.hp <= 0) return;
      let mult = 1 - (e.armor || 0);
      if (e.shieldTimer > 0) mult *= 0.60;
      if (e.vulnTimer > 0) mult *= 1.25;
      const finalDmg = Math.max(1, Math.round(rawDmg * mult));
      e.hp -= finalDmg;
      if (showPop) {
        e.hitTimer = 0.13;
        e.hitAngle = typeof hitAng === 'number' ? hitAng : (this.vfxRng() * Math.PI * 2);
      }

      if (showPop && this.fx.length < 56) {
        const ep = this.getEnemyPos(e);
        const bigHit = isCrit || finalDmg >= 90 || (sourceBeast && finalDmg >= e.maxHp * 0.28);
        this._pushFx({
          kind: 'spark',
          col: ep.x,
          row: ep.y,
          angle: e.hitAngle,
          color: sparkColor || (sourceBeast ? SHZ.BEAST_MAP[sourceBeast.beastId].accent : '#ff9f43'),
          big: Boolean(bigHit),
          seed: this.vfxRng(),
          ttl: 0.20
        });
        this._pushFx({
          kind: 'dmg',
          col: ep.x + (this.fxRng() - 0.5) * 0.25,
          row: ep.y - 0.22,
          text: '-' + finalDmg,
          big: Boolean(bigHit),
          color: bigHit ? '#ffe066' : (e.vulnTimer > 0 ? '#feca57' : '#ffffff'),
          ttl: 0.42
        });
      }

      if (sourceBeast && sourceBeast.type === 'beast') {
        let xpGain = e.hp <= 0 ? (e.isBoss ? 18 : 4) : 0.25;
        if (isFudi) xpGain *= 1.5;
        if (this.passiveTalisman && this.passiveTalisman.id === 'shanhai_scroll') xpGain *= 1.5;
        this._grantBeastXp(sourceBeast, xpGain);
      }

      if (e.hp <= 0) {
        this.kills += 1;
        const coinDrop = e.reward || 1;
        this.spirit += coinDrop;
        const ep = this.getEnemyPos(e);
        if (this.fx.length < 66) {
          this._pushFx({
            kind: 'death_burst',
            col: ep.x,
            row: ep.y,
            isBoss: Boolean(e.isBoss),
            color: e.isBoss ? '#ffd700' : (e.color || '#2c3e50'),
            seed: this.vfxRng(),
            ttl: e.isBoss ? 0.52 : 0.30
          });
        }
        if (!this.isAI) {
          SHZ.sfx.kill(Boolean(e.isBoss));
          if (e.isBoss) this._addShake(3.6, 0.20);
          if (this.fx.length < 68) {
            this._pushFx({
              kind: 'coin_pop',
              col: ep.x,
              row: ep.y,
              amount: coinDrop,
              dx: (this.vfxRng() - 0.5) * 0.45,
              ttl: 0.56
            });
          }
        }
        if (this.spawnQueue.length === 0 && this.enemies.every((m) => m.hp <= 0 || m.uid === e.uid)) {
          if (this.passiveTalisman && this.passiveTalisman.id === 'jubao_basin') {
            this.spirit += 5;
            this._pushFx({ kind: 'text', col: 3.5, row: 2.5, text: '清完本波 +5🪙', color: '#82e0aa', ttl: 1.0 });
          }
        }
      }
    }

    _grantBeastXp(beast, amount) {
      const maxLv = SHZ.MAX_BEAST_LEVEL || 10;
      if (beast.level >= maxLv) {
        beast.level = maxLv;
        beast.xp = beast.xpNeed;
        return;
      }
      beast.xp += amount;
      while (beast.xp >= beast.xpNeed && beast.level < maxLv) {
        beast.xp -= beast.xpNeed;
        beast.level += 1;
        beast.xpNeed = Math.round(beast.xpNeed * 1.38 + 24);
        if (beast.level >= maxLv) {
          beast.xp = beast.xpNeed;
        }
        this._pushFx({
          kind: 'text',
          col: beast.col + 0.5,
          row: beast.row - 0.2,
          text: beast.level >= maxLv ? '满级 Lv.10！' : ('升级 Lv.' + beast.level),
          color: '#ffd700',
          ttl: 0.9
        });
      }
    }

    _addShake(amp, dur) {
      if (this.isAI) return;
      this.shakeAmp = Math.max(this.shakeAmp * (this.shakeTimer / Math.max(0.01, this.shakeMax)), amp || 2);
      this.shakeMax = dur || 0.14;
      this.shakeTimer = Math.max(this.shakeTimer, this.shakeMax);
    }

    _pushFx(item) {
      item.maxTtl = item.ttl || 0.5;
      if (this.fx.length > 72) this.fx.shift();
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

  // 遵守同样从左到右拼字规则的公平电脑对手
  class FairAIPlayer {
    constructor(sim, difficulty) {
      this.sim = sim;
      this.difficulty = difficulty || 'normal';
      this.thinkTimer = 1.0;
      this.interval = difficulty === 'hard' ? 0.60 : (difficulty === 'easy' ? 1.55 : 0.98);
    }

    step(dt, onCrossEvent) {
      if (this.sim.dead) return;
      this.thinkTimer -= dt;
      if (this.thinkTimer > 0) return;
      this.thinkTimer = this.interval;

      // 抽卡区同种同星基础图标优先自动二合一腾格子
      for (let i = 0; i < this.sim.bench.length; i++) {
        for (let j = i + 1; j < this.sim.bench.length; j++) {
          const a = this.sim.bench[i];
          const b = this.sim.bench[j];
          if (a && b && a.kind === 'base' && b.kind === 'base' &&
              a.unitId === b.unitId && (a.star || 1) === (b.star || 1) && (a.star || 1) < SHZ.MAX_STAR) {
            this.sim.moveBenchToBench(i, j);
            return;
          }
        }
      }

      const emptyCount = this.sim.bench.filter((x) => !x).length;
      if ((emptyCount >= 2 && this.sim.spirit >= this.sim.getActualSummonCost(emptyCount)) ||
          (emptyCount >= 1 && this.sim.spirit >= this.sim.getSummonCost())) {
        this.sim.summonBatch();
        return;
      }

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

      // 优先按严格左右顺序拼合神兽，或吞字升级
      for (let i = 0; i < this.sim.bench.length; i++) {
        const card = this.sim.bench[i];
        if (!card || card.kind !== 'beast_part') continue;

        const existingBeast = this._findBoardBeastMatchingChar(card.char);
        if (existingBeast && (this.difficulty !== 'easy' || this.sim.fxRng() < 0.5)) {
          this.sim.placeBenchCard(i, existingBeast.col, existingBeast.row);
          return;
        }

        const partnerSpot = this._findOrderedPartnerSpot(card.char);
        if (partnerSpot) {
          this.sim.placeBenchCard(i, partnerSpot.col, partnerSpot.row);
          return;
        }
      }

      // 若抽卡区已有成对的左+右神兽字，腾出相邻两格直接唤醒
      if (this._tryFuseBenchBeastPair()) return;

      for (let i = 0; i < this.sim.bench.length; i++) {
        const card = this.sim.bench[i];
        if (!card || card.kind !== 'base') continue;
        const openSpot = this._findBestOpenCell(card.unitId === 'farm');
        if (openSpot) {
          this.sim.placeBenchCard(i, openSpot.col, openSpot.row);
          return;
        }
        const mergeTarget = this._findBaseMergeTarget(card.unitId, card.star || 1);
        if (mergeTarget) {
          this.sim.placeBenchCard(i, mergeTarget.col, mergeTarget.row);
          return;
        }
      }

      const freeCells = this._getAllEmptyUnlockedCells();
      let sleepingParts = 0;
      let firstSleeping = null;
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.sim.cells[r][c].unit;
          if (u && u.type === 'beast_part') {
            sleepingParts++;
            if (!firstSleeping) firstSleeping = { col: c, row: r };
          }
        }
      }
      if (freeCells.length >= 2 && sleepingParts < 3) {
        for (let i = 0; i < this.sim.bench.length; i++) {
          const card = this.sim.bench[i];
          if (card && card.kind === 'beast_part') {
            const pairSpot = this._findHorizontalPairSpotForChar(card.char);
            if (pairSpot) {
              this.sim.placeBenchCard(i, pairSpot.col, pairSpot.row);
              return;
            }
          }
        }
      }

      if (freeCells.length <= 1) {
        if (this._mergeAnyBoardPair()) return;
        const baseIdx = this.sim.bench.findIndex((c) => c && c.kind === 'base');
        if (freeCells.length === 0 && baseIdx >= 0 && sleepingParts >= 3 && firstSleeping) {
          this.sim.recycleFromBoard(firstSleeping.col, firstSleeping.row);
          this.sim.placeBenchCard(baseIdx, firstSleeping.col, firstSleeping.row);
          return;
        }
      }
      if (emptyCount === 0) {
        if (this.sim.spirit >= this.sim.getActualSummonCost(0)) {
          this.sim.summonBatch();
          return;
        }
      } else if (freeCells.length <= 2 && emptyCount <= 1) {
        const orphanBase = this.sim.bench.findIndex((c) => c !== null && c.kind === 'base');
        if (orphanBase >= 0) {
          this.sim.recycleFromBench(orphanBase);
          return;
        }
        const orphanPart = this.sim.bench.findIndex((c) => c !== null && c.kind === 'beast_part');
        if (orphanPart >= 0) {
          this.sim.recycleFromBench(orphanPart);
          return;
        }
      }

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

    _findOrderedPartnerSpot(ch) {
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS; c++) {
          const u = this.sim.cells[r][c].unit;
          if (!u || u.type !== 'beast_part') continue;
          // 如果场上 u.char 是左字，那 ch 应该放右边 c + 1
          if (c + 1 < SHZ.GRID_COLS && this.sim._findMatchingBeastOrdered(u.char, ch)) {
            const rc = this.sim.cells[r][c + 1];
            if (!rc.isRoad && rc.unlocked && !rc.unit && rc.craterTimer <= 0) return rc;
          }
          // 如果 ch 是左字，场上 u.char 是右字，那 ch 应该放左边 c - 1
          if (c - 1 >= 0 && this.sim._findMatchingBeastOrdered(ch, u.char)) {
            const lc = this.sim.cells[r][c - 1];
            if (!lc.isRoad && lc.unlocked && !lc.unit && lc.craterTimer <= 0) return lc;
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

    _findHorizontalPairSpotForChar(ch) {
      const beasts = SHZ.CHAR_TO_BEASTS[ch] || [];
      const isLeftChar = beasts.some((b) => b.chars[0] === ch);
      for (let r = 0; r < SHZ.GRID_ROWS; r++) {
        for (let c = 0; c < SHZ.GRID_COLS - 1; c++) {
          const a = this.sim.cells[r][c];
          const b = this.sim.cells[r][c + 1];
          if (!a.isRoad && !b.isRoad && a.unlocked && b.unlocked && !a.unit && !b.unit && a.craterTimer <= 0 && b.craterTimer <= 0) {
            return isLeftChar ? a : b;
          }
        }
      }
      return null;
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

    _tryFuseBenchBeastPair() {
      for (let i = 0; i < this.sim.bench.length; i++) {
        const ca = this.sim.bench[i];
        if (!ca || ca.kind !== 'beast_part') continue;
        for (let j = 0; j < this.sim.bench.length; j++) {
          if (i === j) continue;
          const cb = this.sim.bench[j];
          if (!cb || cb.kind !== 'beast_part') continue;
          if (!this.sim._findMatchingBeastOrdered(ca.char, cb.char)) continue;

          for (let r = 0; r < SHZ.GRID_ROWS; r++) {
            for (let c = 0; c < SHZ.GRID_COLS - 1; c++) {
              const c1 = this.sim.cells[r][c];
              const c2 = this.sim.cells[r][c + 1];
              if (c1.isRoad || !c1.unlocked || c2.isRoad || !c2.unlocked) continue;
              if (c1.craterTimer > 0 || c2.craterTimer > 0) continue;
              if ((c1.unit && c1.unit.type === 'beast') || (c2.unit && c2.unit.type === 'beast')) continue;
              if ((c1.unit && c1.unit.type === 'beast_right') || (c2.unit && c2.unit.type === 'beast_right')) continue;

              if (c1.unit) {
                const eb = this.sim.bench.findIndex((x, k) => !x && k !== i && k !== j);
                if (eb >= 0) this.sim.moveBoardToBench(c, r, eb);
                else this.sim.recycleFromBoard(c, r);
              }
              if (c2.unit) {
                const eb = this.sim.bench.findIndex((x, k) => !x && k !== i && k !== j);
                if (eb >= 0) this.sim.moveBoardToBench(c + 1, r, eb);
                else this.sim.recycleFromBoard(c + 1, r);
              }
              if (!c1.unit && !c2.unit) {
                this.sim.placeBenchCard(i, c, r);
                if (this.sim.bench[j]) this.sim.placeBenchCard(j, c + 1, r);
                return true;
              }
            }
          }
        }
      }
      return false;
    }
  }

  SHZ.BoardSim = BoardSim;
  SHZ.FairAIPlayer = FairAIPlayer;
})(window);

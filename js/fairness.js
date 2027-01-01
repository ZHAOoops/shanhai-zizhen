(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  function mulberry32(a) {
    let state = (a >>> 0) || 0x9e3779b9;
    return function () {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(seed, salt) {
    let h = (seed ^ 0x811c9dc5) >>> 0;
    const s = String(salt);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function shuffleInPlace(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function buildMatchSetup(matchSeed, opts) {
    const options = opts || {};
    const rng = mulberry32(hashSeed(matchSeed, 'match_setup_v1'));

    let mapIndex = Math.floor(rng() * SHZ.MAPS.length);
    if (typeof options.mapIndex === 'number' && options.mapIndex >= 0 && options.mapIndex < SHZ.MAPS.length) {
      mapIndex = options.mapIndex;
    }

    let modifier = SHZ.MODIFIERS[Math.floor(rng() * SHZ.MODIFIERS.length)];
    if (options.modifierId && options.modifierId !== 'random') {
      const found = SHZ.MODIFIERS.find((m) => m.id === options.modifierId);
      if (found) modifier = found;
    }

    let roster = [];
    if (options.poolMode === 'all12') {
      roster = SHZ.BEASTS.slice();
    } else {
      const golds = shuffleInPlace(SHZ.BEASTS.filter((b) => b.rarity === 'gold'), rng);
      const purples = shuffleInPlace(SHZ.BEASTS.filter((b) => b.rarity === 'purple'), rng);
      const pickedGolds = golds.slice(0, 3);
      let pickedPurples = [];
      if (pickedGolds.some((b) => b.family === 'dragon')) {
        const pDragons = purples.filter((b) => b.family === 'dragon');
        const pOthers = purples.filter((b) => b.family !== 'dragon');
        pickedPurples.push(pDragons[0], pOthers[0], pOthers[1]);
      } else {
        pickedPurples = purples.slice(0, 3);
      }
      roster = pickedGolds.concat(pickedPurples);
    }

    const activePool = shuffleInPlace(SHZ.ACTIVE_TALISMANS.slice(), rng).slice(0, 3);
    const passivePool = shuffleInPlace(SHZ.PASSIVE_TALISMANS.slice(), rng).slice(0, 3);

    return {
      seed: matchSeed >>> 0,
      mapIndex,
      map: SHZ.MAPS[mapIndex],
      modifier,
      roster,
      activePool,
      passivePool,
      endless: Boolean(options.endless)
    };
  }

  class SymmetricBagStream {
    constructor(matchSeed, roster, sideTag) {
      this.matchSeed = matchSeed >>> 0;
      this.roster = roster;
      this.sideTag = sideTag || 'P1';
      this.bagIndex = 0;
      this.queue = [];
      this.bonusPairPending = null;
      this.bonusRng = mulberry32(hashSeed(matchSeed, 'chaohuang_' + this.sideTag));
    }

    _generateNextBag() {
      const idx = this.bagIndex++;
      const contentRng = mulberry32(hashSeed(this.matchSeed, 'bag_content_' + idx));
      const bag = [];

      const chiselCount = idx < 2 ? 3 : 2;
      for (let i = 0; i < chiselCount; i++) {
        bag.push({ kind: 'tool', unitId: 'chisel', char: '凿' });
      }

      const golds = this.roster.filter((b) => b.rarity === 'gold');
      const purples = this.roster.filter((b) => b.rarity === 'purple');
      for (let p = 0; p < 2; p++) {
        const useGold = contentRng() < (idx === 0 ? 0.36 : 0.46);
        const pool = useGold && golds.length ? golds : (purples.length ? purples : this.roster);
        const chosen = pool[Math.floor(contentRng() * pool.length)];
        bag.push({ kind: 'beast_part', char: chosen.chars[0], beastHint: chosen.id });
        bag.push({ kind: 'beast_part', char: chosen.chars[1], beastHint: chosen.id });
      }

      const guaranteedBase = ['blade', 'spear', 'bow', 'stomp', 'farm'];
      for (const uid of guaranteedBase) {
        bag.push({ kind: 'base', unitId: uid, char: SHZ.BASE_UNITS[uid].char, star: 1 });
      }
      const extraBasePool = ['blade', 'spear', 'bow', 'stomp', 'blade', 'spear', 'bow', 'farm'];
      while (bag.length < 15) {
        const uid = extraBasePool[Math.floor(contentRng() * extraBasePool.length)];
        bag.push({ kind: 'base', unitId: uid, char: SHZ.BASE_UNITS[uid].char, star: 1 });
      }

      const orderRng = mulberry32(hashSeed(this.matchSeed, 'bag_order_' + idx + '_' + this.sideTag));
      shuffleInPlace(bag, orderRng);
      this.queue.push(...bag);
    }

    drawOne(chaohuangActive) {
      if (this.queue.length < 4) {
        this._generateNextBag();
      }
      const card = this.queue.shift();
      if (chaohuangActive && card.kind === 'base') {
        if (this.bonusPairPending) {
          const ch = this.bonusPairPending;
          this.bonusPairPending = null;
          return { kind: 'beast_part', char: ch };
        }
        if (this.bonusRng() < 0.65) {
          const b = this.roster[Math.floor(this.bonusRng() * this.roster.length)];
          this.bonusPairPending = b.chars[1];
          return { kind: 'beast_part', char: b.chars[0] };
        }
      }
      return card;
    }
  }

  function isCellFudi(matchSeed, col, row, modifierId) {
    const rng = mulberry32(hashSeed(matchSeed, 'fudi_' + col + '_' + row));
    const chance = modifierId === 'lingmai_fudi' ? 0.45 : 0.12;
    return rng() < chance;
  }

  SHZ.mulberry32 = mulberry32;
  SHZ.hashSeed = hashSeed;
  SHZ.buildMatchSetup = buildMatchSetup;
  SHZ.SymmetricBagStream = SymmetricBagStream;
  SHZ.isCellFudi = isCellFudi;
})(window);

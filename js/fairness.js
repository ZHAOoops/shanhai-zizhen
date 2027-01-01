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

    // 全卡池开放：12 只神兽全部进池，不再做 12 选 6 缩池
    const roster = SHZ.BEASTS.slice();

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
      endless: options.endless !== undefined ? Boolean(options.endless) : true
    };
  }

  class SymmetricBagStream {
    constructor(matchSeed, roster, sideTag) {
      this.matchSeed = matchSeed >>> 0;
      this.roster = (roster && roster.length) ? roster : SHZ.BEASTS.slice();
      this.sideTag = sideTag || 'P1';
      this.rng = mulberry32(hashSeed(this.matchSeed, 'pure_random_draw_' + this.sideTag));
    }

    // 每次抽卡完全独立真随机（不保底成对、不按固定牌袋塞牌）
    // 概率分布：神兽单字 32%（高于任一普通图标与铲子，均摊到12神兽24字位） | 铲子12% | 大刀12% | 长枪12% | 弓箭12% | 兽爪10% | 钱田10%
    drawOne(chaohuangActive) {
      const r = this.rng();
      const toolRate = 0.12;
      const beastRate = chaohuangActive ? 0.48 : 0.32;

      if (r < toolRate) {
        return { kind: 'tool', unitId: 'chisel', char: '铲' };
      }

      if (r < toolRate + beastRate) {
        const golds = this.roster.filter((b) => b.rarity === 'gold');
        const purples = this.roster.filter((b) => b.rarity === 'purple');
        // 金色神兽更稀有（占神兽单字的 42%，紫色占 58%），单字左右完全独立随机抽取
        const pickGold = this.rng() < 0.42;
        const pool = (pickGold && golds.length) ? golds : (purples.length ? purples : this.roster);
        const chosen = pool[Math.floor(this.rng() * pool.length)];
        const ch = chosen.chars[this.rng() < 0.5 ? 0 : 1];
        return { kind: 'beast_part', char: ch, beastHint: chosen.id };
      }

      // 剩余 56%（大爆发时 40%）按 12:12:12:10:10 分配给 5 种基础图标
      const br = this.rng() * 56;
      let uid = 'farm';
      if (br < 12) uid = 'blade';
      else if (br < 24) uid = 'spear';
      else if (br < 36) uid = 'bow';
      else if (br < 46) uid = 'stomp';
      return { kind: 'base', unitId: uid, char: SHZ.BASE_UNITS[uid].char, star: 1 };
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

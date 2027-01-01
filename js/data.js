(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  // 8 cols x 6 rows logical grid per half-board
  SHZ.GRID_COLS = 8;
  SHZ.GRID_ROWS = 6;
  SHZ.MERGE_MULT = 1.56; // 基础图标 1星~6星满级约 10 -> 100 攻（每升1星×1.56倍，6星约9.24倍）
  SHZ.MAX_STAR = 6;
  SHZ.MAX_BEAST_LEVEL = 10; // 神兽 10 级满级（1级约 50 攻 -> 10级满级约 200 攻）
  SHZ.SUMMON_COST = 12;     // 首轮抽满5张卡基础花费12金币，中后期随累计抽卡数明显递增
  SHZ.FARM_YIELDS = [0, 1, 2, 3, 4, 6, 8];
  SHZ.getFarmYield = function (star) {
    return SHZ.FARM_YIELDS[Math.min(6, Math.max(1, star || 1))] || 1;
  };

  // 三张地图（名字与说明通俗易懂，预留充足水平双格方便拼合神兽）
  SHZ.MAPS = [
    {
      id: 'longyuan',
      name: '东海水道',
      subtitle: '双湾夹击 · 好摆神兽',
      roadColor: '#9ed6e6',
      roadBorder: '#5ca3b8',
      groundColor: '#dfeee6',
      mobChars: ['虾', '蟹', '鲛', '螺'],
      path: [
        [0,0],[0,1],[0,2],[0,3],[0,4],
        [1,4],[2,4],[3,4],
        [3,3],[3,2],[3,1],
        [4,1],[5,1],[6,1],
        [6,2],[6,3],[6,4],[6,5],[7,5]
      ],
      initialOpen: [
        [1,1],[2,1],[1,2],[2,2],
        [4,2],[5,2],[4,3],[5,3],
        [1,0],[2,0],[1,5],[2,5]
      ]
    },
    {
      id: 'buzhou',
      name: '盘山石道',
      subtitle: 'S型回环 · 火力集中',
      roadColor: '#f0dab6',
      roadBorder: '#c29963',
      groundColor: '#e7edd8',
      mobChars: ['魅', '魍', '魉', '妖'],
      path: [
        [0,1],[1,1],[2,1],[3,1],[4,1],[5,1],[6,1],
        [6,2],[6,3],
        [5,3],[4,3],[3,3],[2,3],[1,3],
        [1,4],[1,5],
        [2,5],[3,5],[4,5],[5,5],[6,5],[7,5]
      ],
      initialOpen: [
        [1,2],[2,2],[3,2],[4,2],[5,2],
        [2,4],[3,4],[4,4],[5,4],
        [1,0],[2,0],[7,4]
      ]
    },
    {
      id: 'youming',
      name: '九曲长桥',
      subtitle: '中路折返 · 多段集火',
      roadColor: '#efd2da',
      roadBorder: '#bc7f92',
      groundColor: '#e6eaf4',
      mobChars: ['鬼', '卒', '怪', '魔'],
      path: [
        [0,0],[1,0],[2,0],
        [2,1],[2,2],[2,3],[2,4],
        [3,4],[4,4],[5,4],
        [5,3],[5,2],[5,1],
        [6,1],[7,1],[7,2],[7,3],[7,4],[7,5]
      ],
      initialOpen: [
        [0,1],[1,1],[0,2],[1,2],
        [3,2],[4,2],[3,3],[4,3],
        [3,0],[4,0],[5,5],[6,5]
      ]
    }
  ];

  // 基础单字卡
  SHZ.BASE_UNITS = {
    blade: {
      id: 'blade',
      char: '刃',
      name: '大刀',
      role: '圆心旋斩',
      color: '#c0392b',
      ink: '#8e1e14',
      atk: 12,
      range: 1.80,
      interval: 0.74,
      pierce: 1,
      aoe: 1.80,
      isRanged: false,
      stroke: 'slash',
      desc: '以自身为圆心挥刀转一圈，周围射程内的怪物全部受高额群伤'
    },
    spear: {
      id: 'spear',
      char: '矛',
      name: '长枪',
      role: '直线穿透',
      color: '#2471a3',
      ink: '#154360',
      atk: 10,
      range: 2.65,
      interval: 0.94,
      pierce: 4,
      aoe: 0,
      isRanged: false,
      stroke: 'pierce',
      desc: '刺出红缨长枪，一下捅穿直线上最多4只怪'
    },
    bow: {
      id: 'bow',
      char: '弦',
      name: '弓箭',
      role: '远程快射',
      color: '#1e8449',
      ink: '#145a32',
      atk: 9,
      range: 3.75,
      interval: 0.60,
      pierce: 1,
      aoe: 0,
      isRanged: true,
      stroke: 'arrow',
      desc: '拉弓连射羽箭，射程远、攻速最快'
    },
    stomp: {
      id: 'stomp',
      char: '爪',
      name: '兽爪',
      role: '扑击群伤',
      color: '#b9770e',
      ink: '#7e5109',
      atk: 11,
      range: 2.15,
      interval: 1.08,
      pierce: 1,
      aoe: 1.25,
      slowPct: 0.25,
      slowDur: 1.2,
      isRanged: false,
      stroke: 'stomp',
      desc: '飞扑重爪砸地，震伤周围一片怪并让怪减速'
    },
    farm: {
      id: 'farm',
      char: '耕',
      name: '钱田',
      role: '种田产钱',
      color: '#2e8b57',
      ink: '#1b5e3a',
      atk: 0,
      range: 0,
      interval: 6.5,
      yieldAmt: 1,
      isRanged: false,
      stroke: 'hoe',
      desc: '不打怪，每隔6.5秒自动产金币（1~6星每次产 1/2/3/4/6/8 金币）'
    },
    chisel: {
      id: 'chisel',
      char: '铲',
      name: '铲子',
      role: '挖开岩石',
      color: '#7f8c8d',
      ink: '#2c3e50',
      isTool: true,
      desc: '拖到深色岩石格上挖出可放兵的空地；全挖开后拖给单位永久+15%攻速'
    }
  };

  // 12 尊大众耳熟能详的中华传统神兽（6 金色 + 6 紫色）
  SHZ.BEASTS = [
    {
      id: 'qinglong',
      name: '青龙',
      chars: ['青', '龙'],
      rarity: 'gold',
      family: 'dragon',
      weapon: '极速剑气',
      color: '#1e8449',
      accent: '#82e0aa',
      atk: 51,
      range: 2.55,
      interval: 0.50,
      pierce: 1,
      auraSpd: 0.12,
      isRanged: false,
      skillEvery: 5,
      skillName: '疾风三连斩',
      skillDesc: '全场最快攻速且令周围友军攻速+12%；每打5下瞬间连砍3刀'
    },
    {
      id: 'baihu',
      name: '白虎',
      chars: ['白', '虎'],
      rarity: 'gold',
      family: 'saint',
      weapon: '利爪猛劈',
      color: '#576574',
      accent: '#feca57',
      atk: 64,
      range: 2.35,
      interval: 0.70,
      pierce: 2,
      isRanged: false,
      skillEvery: 4,
      skillName: '虎爪破甲',
      skillDesc: '近身巨爪高伤；每打4下重扑暴击，并让怪破甲（后续受伤+25%）'
    },
    {
      id: 'zhuque',
      name: '朱雀',
      chars: ['朱', '雀'],
      rarity: 'gold',
      family: 'saint',
      weapon: '连珠火球',
      color: '#c0392b',
      accent: '#ff7675',
      atk: 52,
      range: 3.35,
      interval: 0.52,
      pierce: 1,
      isRanged: true,
      skillEvery: 6,
      skillName: '天降火雨',
      skillDesc: '超快远程火羽；每打6下召唤火雨轰炸4处怪群并持续烧血'
    },
    {
      id: 'xuanwu',
      name: '玄武',
      chars: ['玄', '武'],
      rarity: 'gold',
      family: 'saint',
      weapon: '寒冰冲击',
      color: '#117864',
      accent: '#48c9b0',
      atk: 52,
      range: 2.65,
      interval: 0.84,
      pierce: 1,
      aoe: 1.15,
      isRanged: false,
      skillEvery: 5,
      skillName: '全场冰封',
      skillDesc: '范围减速控场；每打5下爆发寒冰新星，把周围怪物冻住1.4秒'
    },
    {
      id: 'qilin',
      name: '麒麟',
      chars: ['麒', '麟'],
      rarity: 'gold',
      family: 'saint',
      weapon: '天雷轰击',
      color: '#b7950b',
      accent: '#f7dc6f',
      atk: 56,
      range: 3.60,
      interval: 0.74,
      pierce: 1,
      auraDmg: 0.18,
      isRanged: true,
      skillEvery: 5,
      skillName: '五雷轰顶',
      skillDesc: '周围一圈友军伤害+18%；每打5下劈出5道闪电同时电击5只怪'
    },
    {
      id: 'fenghuang',
      name: '凤凰',
      chars: ['凤', '凰'],
      rarity: 'gold',
      family: 'saint',
      weapon: '涅槃火柱',
      color: '#d35400',
      accent: '#f39c12',
      atk: 58,
      range: 2.95,
      interval: 0.76,
      pierce: 4,
      isRanged: false,
      skillEvery: 5,
      skillName: '涅槃烈焰',
      skillDesc: '喷火穿透4只怪；每打5下喷出粗大火柱横扫整排怪并眩晕0.9秒'
    },
    {
      id: 'taotie',
      name: '饕餮',
      chars: ['饕', '餮'],
      rarity: 'purple',
      family: 'fiend',
      weapon: '巨口吞噬',
      color: '#6c3483',
      accent: '#bb8fce',
      atk: 55,
      range: 2.20,
      interval: 0.84,
      pierce: 1,
      aoe: 1.20,
      isRanged: false,
      skillEvery: 5,
      skillName: '一口吞怪',
      skillDesc: '直接秒杀低于18%血的小怪，每吃掉一只永久增加自身攻击力'
    },
    {
      id: 'pixiu',
      name: '貔貅',
      chars: ['貔', '貅'],
      rarity: 'purple',
      family: 'auspice',
      weapon: '招财穿刺',
      color: '#884ea0',
      accent: '#f7dc6f',
      atk: 48,
      range: 2.75,
      interval: 0.68,
      pierce: 2,
      isRanged: false,
      skillEvery: 5,
      skillName: '招财吐金',
      skillDesc: '招财神兽！穿透2只怪，普攻有概率爆1金币，每打5下必吐 3 金币'
    },
    {
      id: 'jiaolong',
      name: '蛟龙',
      chars: ['蛟', '龙'],
      rarity: 'purple',
      family: 'dragon',
      weapon: '激流穿透',
      color: '#2874a6',
      accent: '#85c1e9',
      atk: 53,
      range: 2.95,
      interval: 0.76,
      pierce: 4,
      isRanged: false,
      skillEvery: 4,
      skillName: '蛟龙出海',
      skillDesc: '高压水浪穿透4只怪；每打4下冲浪推退怪物并减速35%'
    },
    {
      id: 'dapeng',
      name: '大鹏',
      chars: ['大', '鹏'],
      rarity: 'purple',
      family: 'auspice',
      weapon: '远程风箭',
      color: '#1f618d',
      accent: '#5dade2',
      atk: 50,
      range: 4.55,
      interval: 0.78,
      pierce: 2,
      isRanged: true,
      skillEvery: 6,
      skillName: '扶摇狂风',
      skillDesc: '全场最远射程；每打6下卷起旋风，把一片怪物顺着路往回吹退'
    },
    {
      id: 'jiuwei',
      name: '九尾',
      chars: ['九', '尾'],
      rarity: 'purple',
      family: 'auspice',
      weapon: '锁定精英',
      color: '#943126',
      accent: '#f5b7b1',
      atk: 54,
      range: 3.45,
      interval: 0.72,
      isRanged: true,
      skillEvery: 4,
      skillName: '百分比克星',
      skillDesc: '优先挑血最多的Boss打，附带怪物当前血量百分比伤害并斩杀残血'
    },
    {
      id: 'nianshou',
      name: '年兽',
      chars: ['年', '兽'],
      rarity: 'purple',
      family: 'fiend',
      weapon: '连环爆炎',
      color: '#ca6f1e',
      accent: '#f8c471',
      atk: 47,
      range: 3.70,
      interval: 0.66,
      bounce: 3,
      isRanged: true,
      skillEvery: 5,
      skillName: '五连爆竹',
      skillDesc: '爆炎火球在3只怪之间来回弹射；每打5下升级为5次高伤弹射'
    }
  ];

  SHZ.BEAST_MAP = {};
  SHZ.CHAR_TO_BEASTS = {};
  for (const b of SHZ.BEASTS) {
    SHZ.BEAST_MAP[b.id] = b;
    for (const ch of b.chars) {
      if (!SHZ.CHAR_TO_BEASTS[ch]) SHZ.CHAR_TO_BEASTS[ch] = [];
      SHZ.CHAR_TO_BEASTS[ch].push(b);
    }
  }

  // 6 个主动技能（手动点击释放）
  SHZ.ACTIVE_TALISMANS = [
    {
      id: 'kunlun_mirror',
      name: '冰封镜',
      icon: '❄',
      cd: 22,
      target: 'enemy_unit',
      shortDesc: '冰冻敌方单位 3.5秒',
      desc: '冻住对手1个单位3.5秒不让它攻击（可点选对手单位，或再点自动冻最强的）'
    },
    {
      id: 'yaofan',
      name: '攻守号角',
      icon: '📯',
      cd: 25,
      target: 'dual_choice',
      shortDesc: '清怪守卫 + 派犀牛攻敌',
      desc: '自家终点放出守卫沿路清怪，同时往对手老家派一只厚血犀牛怪捣乱'
    },
    {
      id: 'chongming_feather',
      name: '神羽加射程',
      icon: '🏹',
      cd: 20,
      target: 'self_ranged',
      shortDesc: '远程射程翻倍 · 永+20%',
      desc: '让我方1个远程单位8秒内射程翻倍、攻速大涨，并永久+20%射程'
    },
    {
      id: 'shennong_cauldron',
      name: '天降金币',
      icon: '💰',
      cd: 23,
      target: 'instant',
      shortDesc: '立得12金币 + 送铲子',
      desc: '立刻获得 12 金币，如果抽卡区有空位再免费送你一把「铲子」挖空地'
    },
    {
      id: 'nuwa_stone',
      name: '基地回血',
      icon: '❤',
      cd: 32,
      target: 'instant',
      shortDesc: '基地+1心 · 震退近门怪',
      desc: '给自家基地恢复 1 颗心（最高6颗），并把快进门的怪物往回震退'
    },
    {
      id: 'fenghuo_mat',
      name: '全军加速',
      icon: '⚡',
      cd: 20,
      target: 'instant',
      shortDesc: '全军攻速 +55% 持续6秒',
      desc: '我方场上所有单位在 6 秒内攻击速度暴涨 55%'
    }
  ];

  // 6 个被动加成（全程自动生效）
  SHZ.PASSIVE_TALISMANS = [
    {
      id: 'hetu_luoshu',
      name: '抽卡打折',
      icon: '🪙',
      shortDesc: '抽卡8折 · 开局+4金币',
      desc: '每次抽卡固定打 8 折（越到后期省得越多），并且开局多送 4 金币'
    },
    {
      id: 'shanhai_scroll',
      name: '神兽快升',
      icon: '🐉',
      shortDesc: '经验+50% · 升级成长高',
      desc: '所有神兽打怪升级速度加快 50%，每次升级加的攻击力更高'
    },
    {
      id: 'kaishan_axe',
      name: '免费开地',
      icon: '⛏',
      shortDesc: '开局开2格 · 挖石返3金',
      desc: '开局自动帮你挖开 2 块岩石，之后每次用「铲子」挖开岩石还返 3 金币'
    },
    {
      id: 'xingtian_drum',
      name: '小兵强化',
      icon: '⚔',
      shortDesc: '图标伤+30% · 升星狂暴',
      desc: '基础图标兵（大刀/长枪/弓箭/兽爪）伤害+30%，二合一升星后攻速狂暴 4 秒'
    },
    {
      id: 'jubao_basin',
      name: '种田暴富',
      icon: '🌾',
      shortDesc: '产钱快35% · 每波奖5金',
      desc: '「钱田」产金币速度加快 35%，每清完一波怪再奖 5 金币'
    },
    {
      id: 'bixie_wood',
      name: '双层护盾',
      icon: '🛡',
      shortDesc: '基地+1心 · 2次免伤盾',
      desc: '基地开局多 1 颗心（6颗），并且免伤震退护盾可以触发 2 次'
    }
  ];

  // 8 种每局特殊效果
  SHZ.MODIFIERS = [
    {
      id: 'baishou_chaohuang',
      name: '神兽大爆发',
      tag: '爽局推荐',
      shortDesc: '凑齐2神兽后单字率大增',
      desc: '当你场上拼出 2 只神兽后，后面随机抽到神兽汉字的概率大幅提高！'
    },
    {
      id: 'longmai_tongyuan',
      name: '龙与凶兽翻倍',
      tag: '双倍伤害',
      shortDesc: '青龙/蛟龙/饕餮/年兽伤×2',
      desc: '带「龙」字的神兽（青龙/蛟龙）和饕餮、年兽，攻击力直接翻倍！'
    },
    {
      id: 'shuangshou_zhengfeng',
      name: '同名狂暴',
      tag: '针锋相对',
      shortDesc: '双方同神兽在场伤害+65%',
      desc: '当你和对手场上同时拥有同一只神兽时，这只神兽攻击力+65%！'
    },
    {
      id: 'tiangong_zhuqi',
      name: '出生满配',
      tag: '开局强势',
      shortDesc: '神兽自带伤+35%且大招更快',
      desc: '神兽一拼出来就自带强化武器：伤害+35%，放大招少打 1 下！'
    },
    {
      id: 'lingmai_fudi',
      name: '遍地金格',
      tag: '挖地惊喜',
      shortDesc: '开局送宝地 · 挖石45%出金',
      desc: '开局送1块金色宝地，用铲子挖岩石有45%概率出金格（站上面经验+50%、攻速+25%）！'
    },
    {
      id: 'fatian_xiangdi',
      name: '大招连发',
      tag: '双重大招',
      shortDesc: '金色神兽大招自动二连发',
      desc: '金色神兽每次放大招后，0.4秒后会自动再补发一次大招！'
    },
    {
      id: 'lingshu_liuzhuan',
      name: '技能快转',
      tag: '高频技能',
      shortDesc: '主动冷却-25% · 开局+5金',
      desc: '双方主动技能冷却缩短 25%，并且开局每人多发 5 金币！'
    },
    {
      id: 'diandao_yinyang',
      name: '技能互换',
      tag: '欢乐整活',
      shortDesc: '每逢4的倍数波互换主动技',
      desc: '每逢第 4、8、12、16… 波（每4波）开始时，你和对手自动互换手里的主动技能！'
    }
  ];

  // 每 4 波登场的 Boss
  SHZ.BOSSES = [
    {
      id: 'xiangliu',
      char: '蛇',
      name: '九头蛇Boss',
      color: '#27ae60',
      hpMult: 2.60,
      speed: 0.52,
      skillDesc: '每隔7秒吐毒雾，让2个防守单位暂时变慢'
    },
    {
      id: 'xingtian',
      char: '刑',
      name: '巨斧战神Boss',
      color: '#c0392b',
      hpMult: 3.00,
      speed: 0.56,
      skillDesc: '每隔7秒劈裂1块空地，暂时不能放兵'
    },
    {
      id: 'jiuying',
      char: '婴',
      name: '水火怪Boss',
      color: '#2980b9',
      hpMult: 3.40,
      speed: 0.60,
      skillDesc: '每隔一段时间撑起水盾减少受到的伤害'
    },
    {
      id: 'hundun',
      char: '沌',
      name: '混沌魔王Boss',
      color: '#8e44ad',
      hpMult: 3.80,
      speed: 0.64,
      skillDesc: '边走边少量回血，考验队伍集火伤害'
    }
  ];

  SHZ.EMOTES = [
    { id: 'gl', text: '🤝 手下留情！' },
    { id: 'lucky', text: '✨ 运气太好了！' },
    { id: 'atk', text: '🔥 吃我一招！' },
    { id: 'help', text: '😱 快守不住啦！' }
  ];
})(window);

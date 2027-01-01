(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  // 8 cols x 6 rows logical grid per half-board
  SHZ.GRID_COLS = 8;
  SHZ.GRID_ROWS = 6;
  SHZ.MERGE_MULT = 1.70; // Authentic 1.7x per star tier (creates spread vs merge tension)
  SHZ.MAX_STAR = 6;
  SHZ.SUMMON_COST = 25;  // Draws up to 5 tiles into empty bench slots (pro-rated if fewer slots open, or batch 5)

  // Three themed winding maps with rich 1x2 horizontal peninsulas
  SHZ.MAPS = [
    {
      id: 'longyuan',
      name: '东海龙渊',
      subtitle: '碧水珊瑚道 · 双岛夹击',
      roadColor: '#1f4e5f',
      roadBorder: '#377d94',
      groundColor: '#1a2430',
      mobChars: ['虾', '蟹', '鲛', '螺'],
      path: [
        [0,0],[0,1],[0,2],[0,3],[0,4],
        [1,4],[2,4],[3,4],
        [3,3],[3,2],[3,1],
        [4,1],[5,1],[6,1],
        [6,2],[6,3],[6,4],[6,5],[7,5]
      ],
      initialOpen: [
        [1,1],[2,1],[1,2],
        [4,2],[5,2],[4,3],
        [1,0],[2,0],[1,5],[2,5]
      ]
    },
    {
      id: 'buzhou',
      name: '不周山麓',
      subtitle: '断柱盘山道 · 回环险隘',
      roadColor: '#4a3728',
      roadBorder: '#7c5d41',
      groundColor: '#231f24',
      mobChars: ['魅', '魍', '魉', '妖'],
      path: [
        [0,1],[1,1],[2,1],[3,1],[4,1],[5,1],[6,1],
        [6,2],[6,3],
        [5,3],[4,3],[3,3],[2,3],[1,3],
        [1,4],[1,5],
        [2,5],[3,5],[4,5],[5,5],[6,5],[7,5]
      ],
      initialOpen: [
        [1,2],[2,2],[3,2],[4,2],
        [2,4],[3,4],[4,4],
        [1,0],[2,0],[7,4]
      ]
    },
    {
      id: 'youming',
      name: '幽冥血海',
      subtitle: '赤渊九曲桥 · 纵深长廊',
      roadColor: '#47212b',
      roadBorder: '#82384a',
      groundColor: '#1e1924',
      mobChars: ['鬼', '煞', '尸', '魔'],
      path: [
        [0,0],[1,0],[2,0],
        [2,1],[2,2],[2,3],[2,4],
        [3,4],[4,4],[5,4],
        [5,3],[5,2],[5,1],
        [6,1],[7,1],[7,2],[7,3],[7,4],[7,5]
      ],
      initialOpen: [
        [0,1],[1,1],[0,2],
        [3,2],[4,2],[3,3],
        [3,0],[4,0],[5,5],[6,5]
      ]
    }
  ];

  // Base single-character Mahjong tiles
  SHZ.BASE_UNITS = {
    blade: {
      id: 'blade',
      char: '刃',
      name: '刃兵',
      role: '近战重劈',
      color: '#c0392b',
      ink: '#8e1e14',
      atk: 28,
      range: 1.65,
      interval: 0.76,
      pierce: 1,
      aoe: 0,
      isRanged: false,
      stroke: 'slash',
      desc: '近身挥刃劈砍单体，面板伤害最高'
    },
    spear: {
      id: 'spear',
      char: '矛',
      name: '矛兵',
      role: '直线贯穿',
      color: '#2471a3',
      ink: '#154360',
      atk: 20,
      range: 2.55,
      interval: 1.02,
      pierce: 4,
      aoe: 0,
      isRanged: false,
      stroke: 'pierce',
      desc: '木柄化矛刺穿直线上最多4只妖物'
    },
    bow: {
      id: 'bow',
      char: '弦',
      name: '弦兵',
      role: '远程速射',
      color: '#1e8449',
      ink: '#145a32',
      atk: 16,
      range: 3.65,
      interval: 0.66,
      pierce: 1,
      aoe: 0,
      isRanged: true,
      stroke: 'arrow',
      desc: '弯弦远射，攻速极快，可受重明羽翻倍射程'
    },
    stomp: {
      id: 'stomp',
      char: '兽',
      name: '兽骑',
      role: '范围践踏',
      color: '#b9770e',
      ink: '#7e5109',
      atk: 19,
      range: 2.05,
      interval: 1.18,
      pierce: 1,
      aoe: 1.15,
      slowPct: 0.20,
      slowDur: 1.0,
      isRanged: false,
      stroke: 'stomp',
      desc: '震地冲击周围群妖并造成短暂减速'
    },
    farm: {
      id: 'farm',
      char: '耕',
      name: '灵农',
      role: '采灵产费',
      color: '#2e8b57',
      ink: '#1b5e3a',
      atk: 0,
      range: 0,
      interval: 3.5,
      yieldAmt: 6,
      isRanged: false,
      stroke: 'hoe',
      desc: '挥锄耕作灵田，每隔数秒产出灵气用于抽牌'
    },
    chisel: {
      id: 'chisel',
      char: '凿',
      name: '开山凿',
      role: '解锁地块',
      color: '#7f8c8d',
      ink: '#2c3e50',
      isTool: true,
      desc: '拖到灰岩封锁格上凿开新地块；若全开可强化任意单位+15%攻速'
    }
  };

  // 12 Dual-Character Shan-Hai-Jing Beasts (6 Gold + 6 Purple)
  SHZ.BEASTS = [
    {
      id: 'zhulong',
      name: '烛龙',
      chars: ['烛', '龙'],
      rarity: 'gold',
      family: 'dragon',
      weapon: '赤炎神链',
      color: '#d35400',
      accent: '#f39c12',
      atk: 74,
      range: 2.85,
      interval: 0.78,
      pierce: 4,
      isRanged: false,
      skillEvery: 5,
      skillName: '赤炎焚道',
      skillDesc: '每5次攻击挥出赤金龙息横扫整条直线，造成240%范围贯穿伤害并眩晕0.85秒'
    },
    {
      id: 'zhuque',
      name: '朱雀',
      chars: ['朱', '雀'],
      rarity: 'gold',
      family: 'saint',
      weapon: '南明离火',
      color: '#c0392b',
      accent: '#ff7675',
      atk: 58,
      range: 3.25,
      interval: 0.54,
      pierce: 1,
      isRanged: true,
      skillEvery: 6,
      skillName: '南明火雨',
      skillDesc: '高频火翎连射；每6次攻击天降南明火雨轰炸妖群并附加灼烧'
    },
    {
      id: 'baihu',
      name: '白虎',
      chars: ['白', '虎'],
      rarity: 'gold',
      family: 'saint',
      weapon: '庚金战戟',
      color: '#576574',
      accent: '#feca57',
      atk: 92,
      range: 2.25,
      interval: 0.72,
      pierce: 2,
      isRanged: false,
      skillEvery: 4,
      skillName: '庚金破军',
      skillDesc: '每4次攻击触发裂空扑杀，造成280%范围暴击并施加破甲（受击增伤25%）'
    },
    {
      id: 'kunpeng',
      name: '鲲鹏',
      chars: ['鲲', '鹏'],
      rarity: 'gold',
      family: 'saint',
      weapon: '扶摇神弓',
      color: '#1f618d',
      accent: '#5dade2',
      atk: 64,
      range: 4.45,
      interval: 0.80,
      pierce: 2,
      isRanged: true,
      skillEvery: 6,
      skillName: '扶摇飓风',
      skillDesc: '超远射程全图压制；每6次攻击卷起飓风将范围内群妖沿路吹退'
    },
    {
      id: 'qilin',
      name: '麒麟',
      chars: ['麒', '麟'],
      rarity: 'gold',
      family: 'saint',
      weapon: '轩辕圣印',
      color: '#b7950b',
      accent: '#f7dc6f',
      atk: 66,
      range: 3.55,
      interval: 0.76,
      pierce: 1,
      auraDmg: 0.18,
      isRanged: true,
      skillEvery: 5,
      skillName: '祥瑞天雷',
      skillDesc: '邻格友军伤害+18%；每5次攻击降下五道祥瑞落雷轰击场上最多5个目标'
    },
    {
      id: 'xuanwu',
      name: '玄武',
      chars: ['玄', '武'],
      rarity: 'gold',
      family: 'saint',
      weapon: '镇海玄甲',
      color: '#117864',
      accent: '#48c9b0',
      atk: 56,
      range: 2.55,
      interval: 0.88,
      pierce: 1,
      aoe: 1.1,
      isRanged: false,
      skillEvery: 5,
      skillName: '玄冥冰封',
      skillDesc: '镇场控制核心；每5次攻击释放寒潮，冻结周围群妖1.4秒并减速'
    },
    {
      id: 'taotie',
      name: '饕餮',
      chars: ['饕', '餮'],
      rarity: 'purple',
      family: 'fiend',
      weapon: '吞天巨锷',
      color: '#6c3483',
      accent: '#bb8fce',
      atk: 62,
      range: 2.10,
      interval: 0.86,
      pierce: 1,
      aoe: 1.15,
      isRanged: false,
      skillEvery: 5,
      skillName: '吞天噬地',
      skillDesc: '直接吞杀低于18%血量的普通小妖并叠加自身攻击力（最高+60%）'
    },
    {
      id: 'qiongqi',
      name: '穷奇',
      chars: ['穷', '奇'],
      rarity: 'purple',
      family: 'fiend',
      weapon: '掠金骨刺',
      color: '#884ea0',
      accent: '#d7bde2',
      atk: 50,
      range: 2.65,
      interval: 0.70,
      pierce: 2,
      isRanged: false,
      skillEvery: 5,
      skillName: '掠宝疾风',
      skillDesc: '打钱滚雪球核心；普攻有概率爆出灵气，每5次攻击必得+9灵气'
    },
    {
      id: 'yinglong',
      name: '应龙',
      chars: ['应', '龙'],
      rarity: 'purple',
      family: 'dragon',
      weapon: '苍渊龙枪',
      color: '#2874a6',
      accent: '#85c1e9',
      atk: 58,
      range: 2.90,
      interval: 0.78,
      pierce: 4,
      isRanged: false,
      skillEvery: 4,
      skillName: '沧渊激流',
      skillDesc: '水流长枪穿透4敌；每4次攻击涌出激流小幅击退并减速35%'
    },
    {
      id: 'qinglong',
      name: '青龙',
      chars: ['青', '龙'],
      rarity: 'purple',
      family: 'dragon',
      weapon: '青木神锋',
      color: '#1e8449',
      accent: '#82e0aa',
      atk: 48,
      range: 2.45,
      interval: 0.52,
      pierce: 1,
      auraSpd: 0.12,
      isRanged: false,
      skillEvery: 5,
      skillName: '青木连斩',
      skillDesc: '极速连击且令邻格友军攻速+12%；每5次攻击瞬间连斩3次'
    },
    {
      id: 'bifang',
      name: '毕方',
      chars: ['毕', '方'],
      rarity: 'purple',
      family: 'auspice',
      weapon: '流火羽翎',
      color: '#ca6f1e',
      accent: '#f8c471',
      atk: 46,
      range: 3.65,
      interval: 0.68,
      bounce: 3,
      isRanged: true,
      skillEvery: 5,
      skillName: '流火燎原',
      skillDesc: '火羽在3只妖物间弹射；每5次攻击强化为5次高伤弹射'
    },
    {
      id: 'jiuwei',
      name: '九尾',
      chars: ['九', '尾'],
      rarity: 'purple',
      family: 'auspice',
      weapon: '幽冥狐火',
      color: '#943126',
      accent: '#f5b7b1',
      atk: 54,
      range: 3.35,
      interval: 0.74,
      isRanged: true,
      skillEvery: 4,
      skillName: '摄魂咒印',
      skillDesc: '优先索敌高血精英/妖王，附带当前生命百分比伤害与残血斩杀'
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

  // 6 Active Talismans (主动灵宝)
  SHZ.ACTIVE_TALISMANS = [
    {
      id: 'kunlun_mirror',
      name: '昆仑镜',
      icon: '镜',
      cd: 22,
      target: 'enemy_unit',
      desc: '凝滞对手最强异兽（或指定目标）3.5秒，使其无法攻击与施法'
    },
    {
      id: 'yaofan',
      name: '招妖幡',
      icon: '幡',
      cd: 26,
      target: 'dual_choice',
      desc: '召唤【精卫战魂】沿自家古道逆向清扫妖群，同时向对手妖门派出一只【蛮荒犀妖】'
    },
    {
      id: 'chongming_feather',
      name: '重明羽',
      icon: '羽',
      cd: 20,
      target: 'self_ranged',
      desc: '赐福己方远程单位（弦/鲲鹏/麒麟/朱雀/毕方/九尾），8秒内射程翻倍且攻速+45%，并永久+20%射程'
    },
    {
      id: 'shennong_cauldron',
      name: '神农鼎',
      icon: '鼎',
      cd: 24,
      target: 'instant',
      desc: '炼化灵气立即获得+42灵气，若备战席有空位额外赐予一枚「凿」字牌'
    },
    {
      id: 'nuwa_stone',
      name: '女娲石',
      icon: '石',
      cd: 34,
      target: 'instant',
      desc: '修复建木神树+1颗灵心（最高6颗），并震退神木前方的迫近妖物'
    },
    {
      id: 'fenghuo_mat',
      name: '风火蒲团',
      icon: '风',
      cd: 21,
      target: 'instant',
      desc: '催动风火之力，己方全场所有单位在5.5秒内攻击速度暴涨+55%'
    }
  ];

  // 6 Passive Talismans (被动灵宝)
  SHZ.PASSIVE_TALISMANS = [
    {
      id: 'hetu_luoshu',
      name: '河图洛书',
      icon: '图',
      desc: '每次聚灵抽牌消耗灵气永久减少4点（25→21），开局额外+15灵气'
    },
    {
      id: 'shanhai_scroll',
      name: '山海绘卷',
      icon: '卷',
      desc: '己方所有异兽获取的升级经验提升+50%，每次升阶攻击额外+4%'
    },
    {
      id: 'kaishan_axe',
      name: '开山神斧',
      icon: '斧',
      desc: '开局自动免费凿开2块岩石格，且每次使用「凿」开格返还+10灵气'
    },
    {
      id: 'xingtian_drum',
      name: '刑天战鼓',
      icon: '鼓',
      desc: '基础字兵（刃/矛/弦/兽）伤害提升+30%，二合一升星后狂暴4秒'
    },
    {
      id: 'jubao_basin',
      name: '聚宝灵盆',
      icon: '盆',
      desc: '「耕」字产灵速度提升+35%，每波清完妖物额外赏赐+12灵气'
    },
    {
      id: 'bixie_wood',
      name: '辟邪神木',
      icon: '木',
      desc: '建木神树初始灵心+1（6颗），且【护木令】可触发2次'
    }
  ];

  // 8 Celestial Modifiers (山海八大天象)
  SHZ.MODIFIERS = [
    {
      id: 'baishou_chaohuang',
      name: '百兽朝凰',
      tag: '最爽天象',
      desc: '当己方在场拼出3只山海异兽后，后续聚灵抽牌将大幅涌现异兽单字！'
    },
    {
      id: 'longmai_tongyuan',
      name: '龙脉同源',
      tag: '羁绊翻倍',
      desc: '拼出「龙」字系（烛龙/应龙/青龙）或凶兽双煞（饕餮/穷奇）时，攻击力直接翻倍！'
    },
    {
      id: 'shuangshou_zhengfeng',
      name: '双兽争锋',
      tag: '镜像激斗',
      desc: '当上下半场双方同时拥有同名异兽在场时，该异兽攻击力暴涨+65%！'
    },
    {
      id: 'tiangong_zhuqi',
      name: '天工铸器',
      tag: '神兵觉醒',
      desc: '异兽拼合诞生瞬间本命灵器直接升为【神铸阶】：伤害+35%，大招所需攻击次数-1！'
    },
    {
      id: 'lingmai_fudi',
      name: '灵脉福地',
      tag: '挖宝翻倍',
      desc: '开局自带1块福地，且用「凿」挖开的新地块有45%概率化为金色福地（升级速度翻倍、攻速+25%）！'
    },
    {
      id: 'fatian_xiangdi',
      name: '法天象地',
      tag: '元神连施',
      desc: '金色品质异兽每次释放大招后，0.4秒后元神法相会再次追放一记65%威力的神通！'
    },
    {
      id: 'lingshu_liuzhuan',
      name: '灵枢流转',
      tag: '极速法宝',
      desc: '双方主动灵宝冷却时间缩短25%，且开局双方额外获得+25灵气！'
    },
    {
      id: 'diandao_yinyang',
      name: '颠倒阴阳',
      tag: '整活互换',
      desc: '每逢第4、8、12波开始时，上下半场双方自动互换手中的主动灵宝并刷新50%冷却！'
    }
  ];

  // Bosses every 4 waves
  SHZ.BOSSES = [
    {
      id: 'xiangliu',
      char: '相',
      name: '九首妖王·相柳',
      color: '#27ae60',
      hpMult: 11.5,
      speed: 0.72,
      skillDesc: '每隔5秒喷吐毒瘴，令2座防守单位攻速降低35%'
    },
    {
      id: 'xingtian',
      char: '刑',
      name: '战神魔影·刑天',
      color: '#c0392b',
      hpMult: 14.0,
      speed: 0.78,
      skillDesc: '每隔6秒挥干戚劈地，短暂震封1块空置地块'
    },
    {
      id: 'jiuying',
      char: '婴',
      name: '水火凶妖·九婴',
      color: '#2980b9',
      hpMult: 16.5,
      speed: 0.80,
      skillDesc: '周期性凝聚玄水护盾，减免40%所受伤害'
    },
    {
      id: 'hundun',
      char: '沌',
      name: '太古凶神·混沌',
      color: '#8e44ad',
      hpMult: 20.0,
      speed: 0.88,
      skillDesc: '狂暴疾行并持续回复生命，考验极致爆发防线'
    }
  ];

  SHZ.EMOTES = [
    { id: 'gl', text: '🤝 承让承让' },
    { id: 'lucky', text: '✨ 欧气爆棚！' },
    { id: 'atk', text: '🔥 看我法宝！' },
    { id: 'help', text: '😱 顶不住啦！' }
  ];
})(window);

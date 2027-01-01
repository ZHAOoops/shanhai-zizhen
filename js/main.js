(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  function randSeed32() {
    if (global.crypto && global.crypto.getRandomValues) {
      const arr = new Uint32Array(1);
      global.crypto.getRandomValues(arr);
      return (arr[0] >>> 0) || 0x13579bdf;
    }
    return ((Math.random() * 0xffffffff) >>> 0) || 0x2468ace0;
  }

  function genRoomCode() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  class GameApp {
    constructor() {
      this.canvas = document.getElementById('battleCanvas');
      this.renderer = new SHZ.BattleRenderer(this.canvas);

      this.screen = 'lobby'; // 'lobby' | 'waiting' | 'draft' | 'battle' | 'ended'
      this.mode = 'ai';      // 'ai' | 'pvp'
      this.role = 'host';    // 'host' | 'guest'
      this.myId = 'p_' + Math.random().toString(36).slice(2, 10);
      this.peerId = null;
      this.roomCode = '';
      this.net = null;
      this.netState = 'disconnected';
      this.netDetail = '';
      this.peerOnline = false;

      // Room creation options
      this.lobbyOpts = {
        mapIndex: -1, // -1 = random
        modifierId: 'random',
        endless: false,
        aiDiff: 'normal'
      };

      this.mySeedPart = randSeed32();
      this.peerSeedPart = 0;
      this.setup = null;

      // Draft state
      this.myPick = { activeId: null, passiveId: null, locked: false };
      this.peerPick = { activeId: null, passiveId: null, locked: false };
      this.draftRemaining = 15;
      this.draftInterval = null;
      this.beaconInterval = null;

      // Battle simulation state
      this.selfSim = null;
      this.aiSim = null;
      this.aiController = null;
      this.oppSnapshot = null;
      this.aiLabel = '普通电脑';
      this.paused = false;

      // Touch / Pointer state (supports BOTH drag-and-drop AND tap-select!)
      this.drag = null;
      this.selected = null;       // { source: 'bench', index } | { source: 'board', col, row }
      this.targetingMode = null;  // null | 'enemy_unit' | 'self_ranged'
      this.targetingTimer = 0;
      this.inspect = null;
      this._longPressTimer = null;
      this._longPressTriggered = false;

      this.toast = null;
      this.selfEmote = null;
      this.oppEmote = null;

      this.lastFrameMs = 0;
      this.syncAccum = 0;

      this._bindDOM();
      this._bindCanvasInput();
      this._handleResize();
      global.addEventListener('resize', () => this._handleResize());
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          SHZ.sfx.unlock();
        }
      });

      this._populateGuideModal(null);
      this._checkUrlAutoJoin();
      requestAnimationFrame((ts) => this._loop(ts));
    }

    _bindDOM() {
      const $ = (id) => document.getElementById(id);

      // Populate modifier selector in lobby
      const modSel = $('optModifier');
      if (modSel) {
        for (const m of SHZ.MODIFIERS) {
          const opt = document.createElement('option');
          opt.value = m.id;
          opt.textContent = m.name + '（' + m.tag + '）';
          modSel.appendChild(opt);
        }
      }

      // Detect WeChat / QQ in-app browser to show non-intrusive fullscreen tip
      const ua = navigator.userAgent || '';
      if (/MicroMessenger|QQ[/]/i.test(ua)) {
        const tip = $('wxTipBanner');
        if (tip) tip.classList.remove('hidden');
      }

      $('btnCreateRoom').addEventListener('click', () => {
        SHZ.sfx.unlock();
        SHZ.sfx.clack();
        this._readLobbyOptions();
        this.startHostRoom(genRoomCode());
      });

      $('btnJoinRoom').addEventListener('click', () => {
        SHZ.sfx.unlock();
        SHZ.sfx.clack();
        const input = $('inputRoomCode');
        const code = (input ? input.value : '').replace(/[^0-9]/g, '').slice(0, 6);
        if (code.length < 4) {
          this._alertLobby('请输入好友发来的 4 位数字房号');
          return;
        }
        this.joinFriendRoom(code);
      });

      $('inputRoomCode').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('btnJoinRoom').click();
      });

      $('btnStartAI').addEventListener('click', () => {
        SHZ.sfx.unlock();
        SHZ.sfx.clack();
        this._readLobbyOptions();
        this.startAIMatch();
      });

      $('btnOpenGuideLobby').addEventListener('click', () => {
        SHZ.sfx.unlock();
        SHZ.sfx.clack();
        this._populateGuideModal(this.setup);
        $('modalGuide').classList.remove('hidden');
      });

      $('btnCloseGuide').addEventListener('click', () => {
        $('modalGuide').classList.add('hidden');
      });

      $('btnCopyInvite').addEventListener('click', () => {
        this.copyRoomInviteLink();
      });

      $('btnCancelWait').addEventListener('click', () => {
        this.returnToLobby();
      });

      $('btnLockDraft').addEventListener('click', () => {
        SHZ.sfx.unlock();
        SHZ.sfx.clack();
        this._lockMyDraft();
      });

      $('btnRematch').addEventListener('click', () => {
        SHZ.sfx.unlock();
        SHZ.sfx.clack();
        this._requestRematch();
      });

      $('btnBackLobbyEnd').addEventListener('click', () => {
        SHZ.sfx.clack();
        this.returnToLobby();
      });

      // Emote quick popover buttons
      const emoteBar = $('emotePopover');
      if (emoteBar) {
        emoteBar.innerHTML = '';
        for (const em of SHZ.EMOTES) {
          const b = document.createElement('button');
          b.className = 'emote-chip';
          b.textContent = em.text;
          b.addEventListener('click', () => {
            emoteBar.classList.add('hidden');
            this._sendEmote(em.text);
          });
          emoteBar.appendChild(b);
        }
      }
    }

    _readLobbyOptions() {
      const mapVal = document.getElementById('optMap').value;
      const modVal = document.getElementById('optModifier').value;
      const modeVal = document.getElementById('optMode').value;
      const aiVal = document.getElementById('optAiDiff').value;

      this.lobbyOpts.mapIndex = mapVal === 'random' ? -1 : parseInt(mapVal, 10);
      this.lobbyOpts.modifierId = modVal || 'random';
      this.lobbyOpts.endless = modeVal === 'endless';
      this.lobbyOpts.aiDiff = aiVal || 'normal';
    }

    _alertLobby(msg) {
      const el = document.getElementById('lobbyNotice');
      if (!el) return;
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(this._lobbyNoticeTimer);
      this._lobbyNoticeTimer = setTimeout(() => el.classList.add('hidden'), 3200);
    }

    _checkUrlAutoJoin() {
      try {
        const params = new URLSearchParams(global.location.search);
        const room = (params.get('room') || '').replace(/[^0-9]/g, '').slice(0, 6);
        if (room.length >= 4) {
          const inp = document.getElementById('inputRoomCode');
          if (inp) inp.value = room;
          this.joinFriendRoom(room);
        }
      } catch (_) {}
    }

    _handleResize() {
      const wrap = document.getElementById('appRoot');
      const rect = wrap ? wrap.getBoundingClientRect() : { width: global.innerWidth, height: global.innerHeight };
      this.renderer.resize(rect.width || global.innerWidth, rect.height || global.innerHeight, 0, 0);
    }

    // ==================== NETWORK & ROOM FLOW ====================
    _ensureTransport(roomCode) {
      if (this.net) this.net.disconnect(true);
      this.net = new SHZ.RoomTransport({
        onStatus: (st, detail) => {
          this.netState = st;
          this.netDetail = detail || '';
          this._updateWaitingRoomUI();
        },
        onOpen: () => {
          this._onTransportOpen();
        },
        onMessage: (payload) => {
          this._onNetMessage(payload);
        },
        onPeerLeft: () => {
          this.peerOnline = false;
          this.showToast('好友连接暂时中断，等待重连…');
        }
      });
      this.net.connect(roomCode);
    }

    startHostRoom(code) {
      this._clearTimers();
      this.mode = 'pvp';
      this.role = 'host';
      this.roomCode = code;
      this.peerId = null;
      this.peerOnline = false;
      this.mySeedPart = randSeed32();
      this.screen = 'waiting';

      this._updateUrlRoomParam(code);
      this._showOverlay('panelWaiting');
      this._updateWaitingRoomUI();
      this._ensureTransport(code);

      this.beaconInterval = setInterval(() => {
        if (this.screen === 'waiting' && this.net && this.net.connected) {
          this.net.send({
            type: 'host_beacon',
            hostId: this.myId,
            seedA: this.mySeedPart,
            opts: this.lobbyOpts
          }, false);
        }
      }, 1400);
    }

    joinFriendRoom(code) {
      this._clearTimers();
      this.mode = 'pvp';
      this.role = 'guest';
      this.roomCode = code;
      this.peerId = null;
      this.peerOnline = false;
      this.mySeedPart = randSeed32();
      this.screen = 'waiting';

      this._updateUrlRoomParam(code);
      this._showOverlay('panelWaiting');
      this._updateWaitingRoomUI();
      this._ensureTransport(code);

      this.beaconInterval = setInterval(() => {
        if (this.screen === 'waiting' && this.net && this.net.connected) {
          this.net.send({
            type: 'guest_hello',
            guestId: this.myId,
            seedB: this.mySeedPart
          }, false);
        }
      }, 1100);
    }

    _onTransportOpen() {
      this._updateWaitingRoomUI();
      if (this.screen === 'waiting') {
        if (this.role === 'host') {
          this.net.send({
            type: 'host_beacon',
            hostId: this.myId,
            seedA: this.mySeedPart,
            opts: this.lobbyOpts
          }, false);
        } else {
          this.net.send({
            type: 'guest_hello',
            guestId: this.myId,
            seedB: this.mySeedPart
          }, true);
        }
      } else if (this.screen === 'battle' && this.selfSim) {
        // Immediately sync board snapshot after mobile app-switch reconnect!
        this.net.send({
          type: 'state_sync',
          fromId: this.myId,
          snap: this.selfSim.serializeSnapshot()
        }, false);
      }
    }

    _onNetMessage(msg) {
      if (!msg || !msg.type) return;
      this.peerOnline = true;

      if (msg.type === 'guest_hello' && this.role === 'host') {
        if (this.screen === 'waiting') {
          this.peerId = msg.guestId;
          this.peerSeedPart = msg.seedB >>> 0;
          const jointSeed = (this.mySeedPart ^ this.peerSeedPart) >>> 0;
          const opts = {
            mapIndex: this.lobbyOpts.mapIndex >= 0 ? this.lobbyOpts.mapIndex : undefined,
            modifierId: this.lobbyOpts.modifierId,
            endless: this.lobbyOpts.endless
          };
          this.net.send({
            type: 'match_init',
            hostId: this.myId,
            guestId: this.peerId,
            matchSeed: jointSeed,
            opts
          }, true);
          this._enterDraftPhase(jointSeed, opts);
        } else if (this.screen === 'draft' && msg.guestId === this.peerId && this.setup) {
          // Re-send match_init if guest missed first packet
          this.net.send({
            type: 'match_init',
            hostId: this.myId,
            guestId: this.peerId,
            matchSeed: this.setup.seed,
            opts: {
              mapIndex: this.setup.mapIndex,
              modifierId: this.setup.modifier.id,
              endless: this.setup.endless
            }
          }, true);
        }
        return;
      }

      if (msg.type === 'host_beacon' && this.role === 'guest' && this.screen === 'waiting') {
        this.net.send({
          type: 'guest_hello',
          guestId: this.myId,
          seedB: this.mySeedPart
        }, true);
        return;
      }

      if (msg.type === 'match_init' && this.role === 'guest') {
        if (!msg.guestId || msg.guestId === this.myId) {
          if (this.screen === 'waiting' || (this.screen === 'ended' && this._waitingRematch)) {
            this._waitingRematch = false;
            this.peerId = msg.hostId;
            this._enterDraftPhase(msg.matchSeed >>> 0, msg.opts || {});
          }
        }
        return;
      }

      if (msg.type === 'draft_lock') {
        this.peerPick = {
          activeId: msg.activeId,
          passiveId: msg.passiveId,
          locked: true
        };
        const statusEl = document.getElementById('draftPeerStatus');
        if (statusEl) statusEl.textContent = '🟢 好友已选好技能，等待开战！';
        this._checkBothDraftsReady();
        return;
      }

      if (msg.type === 'pause_toggle' && this.screen === 'battle') {
        this.paused = Boolean(msg.paused);
        this.showToast(this.paused ? '⏸ 好友暂停了对局' : '▶ 好友恢复了对局');
        return;
      }

      if (msg.type === 'state_sync' && this.screen === 'battle') {
        this.oppSnapshot = msg.snap;
        if (this.selfSim && msg.snap && Array.isArray(msg.snap.beasts)) {
          this.selfSim.opponentBeastIds = new Set(msg.snap.beasts);
        }
        return;
      }

      if (msg.type === 'cross_event' && this.screen === 'battle' && this.selfSim) {
        this.selfSim.applyIncomingCrossEvent(msg.ev);
        SHZ.sfx.leak();
        return;
      }

      if (msg.type === 'emote' && msg.text) {
        this.oppEmote = { text: msg.text, ttl: 2.8 };
        SHZ.sfx.clack();
        return;
      }

      if (msg.type === 'player_defeated' && this.screen === 'battle') {
        this._finishMatch(true, '对手基地血量归零，你赢下了本局对决！');
        return;
      }

      if (msg.type === 'player_cleared_16' && this.screen === 'battle') {
        this._finishMatch(false, '对手率先守住全部16波怪物，抢先获胜！');
        return;
      }

      if (msg.type === 'rematch_req') {
        this._peerRematchSeed = msg.seedPart >>> 0;
        if (this._waitingRematch) {
          this._triggerPvPRematchNow();
        } else {
          const sub = document.getElementById('endRematchHint');
          if (sub) sub.textContent = '🔥 好友已点击「再来一局」，点击下方按钮立即开战！';
        }
      }
    }

    _updateWaitingRoomUI() {
      const codeEl = document.getElementById('waitRoomCode');
      const titleEl = document.getElementById('waitTitle');
      const statusEl = document.getElementById('waitNetStatus');
      const linkBox = document.getElementById('waitInviteUrl');
      if (codeEl) codeEl.textContent = this.roomCode || '----';
      if (titleEl) {
        titleEl.textContent = this.role === 'host' ? '好友房间已创建' : ('正在加入房间 ' + this.roomCode);
      }
      if (statusEl) {
        if (this.netState === 'connected') {
          statusEl.textContent = this.role === 'host'
            ? ('🟢 已连上免服通道（' + this.netDetail + '）· 发链接给好友点开即进')
            : ('🟢 已连上免服通道（' + this.netDetail + '）· 正在与房主握手…');
        } else {
          statusEl.textContent = '🟡 ' + (this.netDetail || '正在连接联机信令通道…');
        }
      }
      if (linkBox) {
        linkBox.textContent = this._buildInviteUrl();
      }
    }

    _buildInviteUrl() {
      try {
        const u = new URL(global.location.href);
        u.searchParams.set('room', this.roomCode);
        return u.toString();
      } catch (_) {
        return global.location.href.split('?')[0] + '?room=' + this.roomCode;
      }
    }

    _updateUrlRoomParam(code) {
      try {
        if (global.location.protocol.startsWith('http')) {
          const u = new URL(global.location.href);
          if (code) u.searchParams.set('room', code);
          else u.searchParams.delete('room');
          global.history.replaceState({}, '', u.toString());
        }
      } catch (_) {}
    }

    copyRoomInviteLink() {
      const url = this._buildInviteUrl();
      const shareText = '来《山海字阵》真人对战！无广告纯公平，点链接直接进房（或输房号 ' + this.roomCode + '）：' + String.fromCharCode(10) + url;
      const done = () => {
        SHZ.sfx.summon();
        this.showToast('✅ 邀请链接已复制，快去微信/QQ粘贴给好友！');
        const btn = document.getElementById('btnCopyInvite');
        if (btn) {
          const orig = btn.textContent;
          btn.textContent = '✅ 已复制！去微信/QQ粘贴给好友';
          setTimeout(() => { btn.textContent = orig; }, 2200);
        }
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareText).then(done).catch(() => this._fallbackCopy(shareText, done));
      } else {
        this._fallbackCopy(shareText, done);
      }
    }

    _fallbackCopy(str, cb) {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      document.body.removeChild(ta);
      if (cb) cb();
    }

    // ==================== AI & DRAFT PHASE ====================
    startAIMatch() {
      this._clearTimers();
      this.mode = 'ai';
      this.role = 'host';
      this.roomCode = '';
      this._updateUrlRoomParam('');
      const seed = randSeed32();
      const opts = {
        mapIndex: this.lobbyOpts.mapIndex >= 0 ? this.lobbyOpts.mapIndex : undefined,
        modifierId: this.lobbyOpts.modifierId,
        endless: this.lobbyOpts.endless
      };
      const diffLabels = { easy: '简单电脑', normal: '普通电脑', hard: '困难电脑' };
      this.aiLabel = diffLabels[this.lobbyOpts.aiDiff] || '普通电脑';
      this._enterDraftPhase(seed, opts);
    }

    _enterDraftPhase(matchSeed, opts) {
      this._clearTimers();
      this.setup = SHZ.buildMatchSetup(matchSeed, opts);
      this._populateGuideModal(this.setup);

      this.myPick = {
        activeId: this.setup.activePool[0].id,
        passiveId: this.setup.passivePool[0].id,
        locked: false
      };
      this.peerPick = {
        activeId: this.setup.activePool[0].id,
        passiveId: this.setup.passivePool[0].id,
        locked: this.mode === 'ai'
      };

      this.screen = 'draft';
      this._renderDraftModal();
      this._showOverlay('panelDraft');
      SHZ.sfx.summon();
    }

    _renderDraftModal() {
      const s = this.setup;
      document.getElementById('draftMapName').textContent = s.map.name + ' · ' + (s.endless ? '无尽模式' : '标准16波');
      document.getElementById('draftModBadge').textContent = '【本局效果 · ' + s.modifier.name + '】' + s.modifier.desc;

      // Render 6-Beast Roster chips so players know every pair in this match!
      const rosterBox = document.getElementById('draftRosterList');
      rosterBox.innerHTML = '';
      for (const b of s.roster) {
        const chip = document.createElement('span');
        chip.className = 'roster-chip ' + (b.rarity === 'gold' ? 'gold' : 'purple');
        chip.textContent = '左「' + b.chars[0] + '」+右「' + b.chars[1] + '」→ ' + b.name;
        rosterBox.appendChild(chip);
      }

      const renderCards = (containerId, pool, groupKey) => {
        const box = document.getElementById(containerId);
        box.innerHTML = '';
        for (const item of pool) {
          const div = document.createElement('div');
          div.className = 'draft-card' + (this.myPick[groupKey] === item.id ? ' selected' : '');
          div.innerHTML =
            '<div class="dc-head"><span class="dc-icon">' + item.icon + '</span><strong>' + item.name + '</strong>' +
            (item.cd ? '<span class="dc-cd">' + item.cd + 's</span>' : '') +
            '</div><div class="dc-desc">' + item.desc + '</div>';
          div.addEventListener('click', () => {
            if (this.myPick.locked) return;
            SHZ.sfx.clack();
            this.myPick[groupKey] = item.id;
            Array.from(box.children).forEach((el) => el.classList.remove('selected'));
            div.classList.add('selected');
          });
          box.appendChild(div);
        }
      };

      renderCards('draftActivePool', s.activePool, 'activeId');
      renderCards('draftPassivePool', s.passivePool, 'passiveId');

      const lockBtn = document.getElementById('btnLockDraft');
      lockBtn.disabled = false;
      lockBtn.textContent = '⚔ 选好技能 · 开始对战';

      const peerSt = document.getElementById('draftPeerStatus');
      peerSt.textContent = this.mode === 'ai'
        ? ('🤖 对手：' + this.aiLabel + ' 已就绪 · 不限时慢慢挑选')
        : '⏳ 不限时自由查看，双方都点下方按钮后开始对战';
    }

    _lockMyDraft() {
      if (this.myPick.locked) return;
      this.myPick.locked = true;
      const lockBtn = document.getElementById('btnLockDraft');
      if (lockBtn) {
        lockBtn.disabled = true;
        lockBtn.textContent = '✅ 已锁定，等待对手…';
      }
      if (this.mode === 'pvp' && this.net) {
        const sendLock = () => {
          if (this.screen === 'draft' && this.net) {
            this.net.send({
              type: 'draft_lock',
              fromId: this.myId,
              activeId: this.myPick.activeId,
              passiveId: this.myPick.passiveId
            }, true);
          }
        };
        sendLock();
        this.draftInterval = setInterval(sendLock, 2500);
      }
      this._checkBothDraftsReady();
    }

    _checkBothDraftsReady() {
      if (this.screen !== 'draft') return;
      if (this.myPick.locked && this.peerPick.locked) {
        this._startBattleNow();
      }
    }

    // ==================== BATTLE START & LOOP ====================
    _startBattleNow() {
      this._clearTimers();
      this._hideAllOverlays();
      this.screen = 'battle';
      this.paused = false;
      this._handleResize();

      const mySide = this.role === 'host' ? 'P1' : 'P2';
      this.selfSim = new SHZ.BoardSim(this.setup, mySide, false);
      this.selfSim.applyDraft(this.myPick.activeId, this.myPick.passiveId);

      this.drag = null;
      this.selected = null;
      this.targetingMode = null;
      this.inspect = null;

      if (this.mode === 'ai') {
        this.aiSim = new SHZ.BoardSim(this.setup, 'P2', true);
        // Pick varied valid draft for AI from the same shared 3+3 pool
        const rng = SHZ.mulberry32(SHZ.hashSeed(this.setup.seed, 'ai_draft'));
        const aiAct = this.setup.activePool[Math.floor(rng() * this.setup.activePool.length)];
        const aiPas = this.setup.passivePool[Math.floor(rng() * this.setup.passivePool.length)];
        this.aiSim.applyDraft(aiAct.id, aiPas.id);
        this.peerPick.activeId = aiAct.id;
        this.peerPick.passiveId = aiPas.id;

        this.aiController = new SHZ.FairAIPlayer(this.aiSim, this.lobbyOpts.aiDiff);
        this.oppSnapshot = this.aiSim.serializeSnapshot();
      } else {
        this.aiSim = null;
        this.aiController = null;
        this.oppSnapshot = {
          hp: this.peerPick.passiveId === 'bixie_wood' ? 6 : 5,
          maxHp: this.peerPick.passiveId === 'bixie_wood' ? 6 : 5,
          shields: this.peerPick.passiveId === 'bixie_wood' ? 2 : 1,
          wave: 0,
          kills: 0,
          spirit: 10,
          actId: this.peerPick.activeId,
          pasId: this.peerPick.passiveId,
          beasts: [],
          grid: [],
          mobs: []
        };
      }

      this.lastFrameMs = performance.now();
      this.syncAccum = 0;
      this.showToast('🎲 点右下角「抽卡」，打怪掉金币，按左→右顺序拼出神兽！');
    }

    _loop(nowMs) {
      requestAnimationFrame((ts) => this._loop(ts));

      if (!this.lastFrameMs) this.lastFrameMs = nowMs;
      let rawDt = (nowMs - this.lastFrameMs) * 0.001;
      this.lastFrameMs = nowMs;
      if (rawDt < 0) rawDt = 0;

      // Decay UI toasts & emotes
      const uiDt = Math.min(0.1, rawDt);
      if (this.toast && this.toast.ttl > 0) this.toast.ttl -= uiDt;
      if (this.selfEmote && this.selfEmote.ttl > 0) this.selfEmote.ttl -= uiDt;
      if (this.oppEmote && this.oppEmote.ttl > 0) this.oppEmote.ttl -= uiDt;
      if (this.targetingTimer > 0) {
        this.targetingTimer -= uiDt;
        if (this.targetingTimer <= 0) this.targetingMode = null;
      }

      if (this.screen !== 'battle' || !this.selfSim) return;

      // Cap catch-up to 6s in smooth 50ms steps so returning from background WeChat reply stays smooth
      if (!this.paused) {
        let rem = Math.min(rawDt, 6.0);
        while (rem > 0.0001 && this.screen === 'battle' && !this.paused) {
          const stepDt = Math.min(rem, 0.05);
          rem -= stepDt;
          this._stepBattleTick(stepDt);
        }
      }

      if (this.screen === 'battle') {
        this.renderer.render(this._buildRenderState());
      }
    }

    _buildRenderState() {
      return {
        mode: this.mode,
        roomCode: this.roomCode,
        netState: this.netState,
        peerOnline: this.peerOnline,
        aiLabel: this.aiLabel,
        paused: this.paused,
        setup: this.setup,
        selfSim: this.selfSim,
        oppSnapshot: this.oppSnapshot,
        drag: this.drag,
        selected: this.selected,
        targetingMode: this.targetingMode,
        inspect: this.inspect,
        toast: this.toast,
        selfEmote: this.selfEmote,
        oppEmote: this.oppEmote,
        getActiveHeldCard: () => this._getActiveHeldCard()
      };
    }

    _stepBattleTick(dt) {
      const selfEvents = this.selfSim.step(dt) || [];
      for (const ev of selfEvents) {
        if (ev.type === 'wave_start') {
          // 颠倒阴阳: Swap active talismans on wave 4, 8, 12!
          if (this.setup.modifier.id === 'diandao_yinyang' && (ev.wave === 4 || ev.wave === 8 || ev.wave === 12)) {
            this._performYinYangTalismanSwap();
          }
        } else if (ev.type === 'defeat') {
          if (this.mode === 'pvp' && this.net) {
            this.net.send({ type: 'player_defeated', wave: this.selfSim.wave, kills: this.selfSim.kills }, true);
          }
          this._finishMatch(false, '基地血量耗尽，遗憾落败！');
          return;
        } else if (ev.type === 'victory_clear') {
          if (this.mode === 'pvp' && this.net) {
            this.net.send({ type: 'player_cleared_16', kills: this.selfSim.kills }, true);
          }
          this._finishMatch(true, '恭喜守住全部 16 波怪物进攻，大获全胜！');
          return;
        }
      }

      if (this.mode === 'ai' && this.aiSim && this.aiController) {
        // Sync 双兽争锋 sets between Player and AI
        this.selfSim.opponentBeastIds = this.aiSim.getBoardBeastIdSet();
        this.aiSim.opponentBeastIds = this.selfSim.getBoardBeastIdSet();

        this.aiController.step(dt, (crossEv) => {
          this.selfSim.applyIncomingCrossEvent(crossEv);
        });
        const aiEvents = this.aiSim.step(dt) || [];
        for (const aev of aiEvents) {
          if (aev.type === 'defeat') {
            this._finishMatch(true, this.aiLabel + ' 的基地失守，你赢得了胜利！');
            return;
          } else if (aev.type === 'victory_clear') {
            this._finishMatch(false, this.aiLabel + ' 率先清完第 16 波 Boss！');
            return;
          }
        }
        this.syncAccum += dt;
        if (this.syncAccum >= 0.16) {
          this.syncAccum = 0;
          this.oppSnapshot = this.aiSim.serializeSnapshot();
        }
      } else if (this.mode === 'pvp' && this.net) {
        this.syncAccum += dt;
        if (this.syncAccum >= 0.25) {
          this.syncAccum = 0;
          this.net.send({
            type: 'state_sync',
            fromId: this.myId,
            snap: this.selfSim.serializeSnapshot()
          }, false);
        }
      }
    }

    _performYinYangTalismanSwap() {
      if (!this.selfSim) return;
      const myCur = this.selfSim.activeTalisman ? this.selfSim.activeTalisman.id : null;
      const oppCur = (this.oppSnapshot && this.oppSnapshot.actId) || this.peerPick.activeId;
      if (!myCur || !oppCur) return;
      this.selfSim.applyIncomingCrossEvent({ kind: 'swap_talisman', newActiveId: oppCur });
      if (this.aiSim) {
        this.aiSim.applyIncomingCrossEvent({ kind: 'swap_talisman', newActiveId: myCur });
      }
    }

    // ==================== TOUCH / POINTER INTERACTION ====================
    _getActiveHeldCard() {
      if (!this.selfSim) return null;
      if (this.drag && this.drag.moved) {
        if (this.drag.source === 'bench') return this.selfSim.bench[this.drag.index];
        if (this.drag.source === 'board') {
          const cell = this.selfSim.cells[this.drag.row] && this.selfSim.cells[this.drag.row][this.drag.col];
          return this.selfSim._resolveMasterUnit(cell);
        }
      }
      if (this.selected) {
        if (this.selected.source === 'bench') return this.selfSim.bench[this.selected.index];
        if (this.selected.source === 'board') {
          const cell = this.selfSim.cells[this.selected.row] && this.selfSim.cells[this.selected.row][this.selected.col];
          return this.selfSim._resolveMasterUnit(cell);
        }
      }
      return null;
    }

    _canvasCoords(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    }

    _bindCanvasInput() {
      const clearLongPress = () => {
        if (this._longPressTimer) {
          clearTimeout(this._longPressTimer);
          this._longPressTimer = null;
        }
      };

      this.canvas.addEventListener('pointerdown', (e) => {
        if (this.screen !== 'battle' || !this.selfSim) return;
        e.preventDefault();
        SHZ.sfx.unlock();

        clearLongPress();
        this._longPressTriggered = false;
        if (this.inspect && this.inspect.pinned) {
          this.inspect = null;
        }

        const emPop = document.getElementById('emotePopover');
        if (emPop && !emPop.classList.contains('hidden')) {
          emPop.classList.add('hidden');
        }

        const pt = this._canvasCoords(e);

        // 手机触摸长按（~300ms）弹出清晰白话属性与用途说明卡
        if (e.pointerType !== 'mouse') {
          this._longPressTimer = setTimeout(() => {
            this._longPressTimer = null;
            if (this.screen !== 'battle' || !this.selfSim) return;
            const info = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
            if (info) {
              this._longPressTriggered = true;
              this.drag = null;
              this.inspect = Object.assign({ pinned: true }, info);
              SHZ.sfx.clack();
            }
          }, 300);
        }

        const hit = this.renderer.hitTest(pt.x, pt.y);
        if (!hit) {
          this.selected = null;
          this.targetingMode = null;
          return;
        }

        // Start potential drag if pressing a non-empty bench slot or player board unit
        if (hit.kind === 'bench' && this.selfSim.bench[hit.index]) {
          this.drag = {
            pointerId: e.pointerId,
            source: 'bench',
            index: hit.index,
            startX: pt.x,
            startY: pt.y,
            x: pt.x,
            y: pt.y,
            moved: false
          };
          try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }

        if (hit.kind === 'self_cell') {
          const cell = this.selfSim.cells[hit.row][hit.col];
          const master = this.selfSim._resolveMasterUnit(cell);
          // Only start board drag if NOT currently holding a selected bench/board item to drop here!
          if (master && !this.selected && !this.targetingMode) {
            this.drag = {
              pointerId: e.pointerId,
              source: 'board',
              col: master.col,
              row: master.row,
              startX: pt.x,
              startY: pt.y,
              x: pt.x,
              y: pt.y,
              moved: false
            };
            try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
            return;
          }
        }

        this._handleTapAction(hit, pt);
      }, { passive: false });

      this.canvas.addEventListener('pointermove', (e) => {
        if (this.screen !== 'battle' || !this.selfSim) return;
        const pt = this._canvasCoords(e);

        // 电脑端鼠标移到任何宝地、神兽、武器、怪物或按钮上实时显示说明卡
        if (!this.drag && e.pointerType === 'mouse') {
          this.inspect = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
          return;
        }

        if (!this.drag || e.pointerId !== this.drag.pointerId) return;
        e.preventDefault();
        this.drag.x = pt.x;
        this.drag.y = pt.y;
        const dx = pt.x - this.drag.startX;
        const dy = pt.y - this.drag.startY;
        if (!this.drag.moved && (dx * dx + dy * dy > 64)) {
          this.drag.moved = true;
          this.selected = null;
          this.inspect = null;
          clearLongPress();
        }
      }, { passive: false });

      const finishPointer = (e) => {
        clearLongPress();
        if (this._longPressTriggered) {
          this._longPressTriggered = false;
          this.drag = null;
          return;
        }
        if (!this.drag || e.pointerId !== this.drag.pointerId) return;
        const d = this.drag;
        this.drag = null;
        const pt = this._canvasCoords(e);

        if (!d.moved) {
          // Treated as a crisp tap!
          if (d.source === 'bench') {
            this._handleTapAction({ kind: 'bench', index: d.index }, pt);
          } else if (d.source === 'board') {
            this._handleTapAction({ kind: 'self_cell', col: d.col, row: d.row }, pt);
          }
          return;
        }

        let heldCard = null;
        if (d.source === 'bench') {
          heldCard = this.selfSim.bench[d.index];
        } else if (d.source === 'board') {
          const srcCell = this.selfSim.cells[d.row] && this.selfSim.cells[d.row][d.col];
          heldCard = this.selfSim._resolveMasterUnit(srcCell);
        }

        const dropHit = this.renderer.findSmartDropTarget(pt.x, pt.y, this.selfSim, heldCard, d);

        // Completed drag-and-drop!
        if (dropHit && dropHit.kind === 'recycle') {
          if (d.source === 'bench') {
            const gain = this.selfSim.recycleFromBench(d.index);
            if (gain > 0) this.showToast('💰 卖掉卡牌 +' + gain + ' 金币');
          } else if (d.source === 'board') {
            const gain = this.selfSim.recycleFromBoard(d.col, d.row);
            if (gain > 0) this.showToast('💰 卖掉单位 +' + gain + ' 金币');
          }
          return;
        }

        if (dropHit && dropHit.kind === 'bench') {
          if (d.source === 'board') {
            const res = this.selfSim.moveBoardToBench(d.col, d.row, dropHit.index);
            if (!res.ok && res.reason) this.showToast(res.reason);
          } else if (d.source === 'bench') {
            const res = this.selfSim.moveBenchToBench(d.index, dropHit.index);
            if (!res.ok && res.reason) this.showToast(res.reason);
          }
          return;
        }

        if (dropHit && dropHit.kind === 'self_cell') {
          if (d.source === 'bench') {
            const res = this.selfSim.placeBenchCard(d.index, dropHit.col, dropHit.row);
            if (!res.ok && res.reason) this.showToast(res.reason);
          } else if (d.source === 'board') {
            const res = this.selfSim.moveBoardUnit(d.col, d.row, dropHit.col, dropHit.row);
            if (!res.ok && res.reason) this.showToast(res.reason);
          }
        }
      };

      this.canvas.addEventListener('pointerup', finishPointer);
      this.canvas.addEventListener('pointercancel', () => {
        clearLongPress();
        this._longPressTriggered = false;
        this.drag = null;
      });
      this.canvas.addEventListener('pointerleave', () => {
        if (this.inspect && !this.inspect.pinned) {
          this.inspect = null;
        }
      });
    }

    _handleTapAction(hit, pt) {
      if (!hit || !this.selfSim) return;

      if (hit.kind === 'exit') {
        if (global.confirm('确定退出当前对局返回大厅吗？')) {
          this.returnToLobby();
        }
        return;
      }

      if (hit.kind === 'room_copy') {
        if (this.mode === 'pvp') this.copyRoomInviteLink();
        return;
      }

      if (hit.kind === 'pause') {
        this.paused = !this.paused;
        SHZ.sfx.clack();
        if (this.mode === 'pvp' && this.net) {
          this.net.send({ type: 'pause_toggle', paused: this.paused }, true);
        }
        this.showToast(this.paused ? '⏸ 已暂停（暂停时仍可查看或调换阵型）' : '▶ 继续战斗');
        return;
      }

      if (hit.kind === 'mute') {
        const muted = SHZ.sfx.toggleMute();
        this.showToast(muted ? '🔇 已静音' : '🔊 音效已开启');
        return;
      }

      if (hit.kind === 'guide') {
        this._populateGuideModal(this.setup);
        document.getElementById('modalGuide').classList.remove('hidden');
        return;
      }

      if (hit.kind === 'modifier_info') {
        if (pt) {
          const info = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
          if (info) {
            this.inspect = Object.assign({ pinned: true }, info);
            return;
          }
        }
        const m = this.setup.modifier;
        this.showToast('【' + m.name + '】' + m.desc);
        return;
      }

      if (hit.kind === 'passive_talisman') {
        if (pt) {
          const info = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
          if (info) {
            this.inspect = Object.assign({ pinned: true }, info);
            return;
          }
        }
        const p = this.selfSim.passiveTalisman;
        if (p) this.showToast('【' + p.name + '】' + p.desc);
        return;
      }

      if (hit.kind === 'emote') {
        const pop = document.getElementById('emotePopover');
        if (pop) pop.classList.toggle('hidden');
        return;
      }

      if (hit.kind === 'summon') {
        const res = this.selfSim.summonBatch();
        if (!res.ok && res.reason) this.showToast(res.reason);
        return;
      }

      if (hit.kind === 'active_talisman') {
        this._onTapActiveTalisman();
        return;
      }

      if (hit.kind === 'opp_cell' && this.targetingMode === 'enemy_unit') {
        this._executeActiveTalisman({ col: hit.col, row: hit.row });
        this.targetingMode = null;
        return;
      }
      if (hit.kind === 'opp_cell' && pt) {
        const info = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
        if (info) {
          this.inspect = Object.assign({ pinned: true }, info);
        }
        return;
      }

      if (hit.kind === 'self_cell' && this.targetingMode === 'self_ranged') {
        this._executeActiveTalisman({ col: hit.col, row: hit.row });
        this.targetingMode = null;
        return;
      }

      if (hit.kind === 'recycle') {
        if (this.selected) {
          if (this.selected.source === 'bench') {
            const gain = this.selfSim.recycleFromBench(this.selected.index);
            if (gain > 0) this.showToast('💰 卖掉卡牌 +' + gain + ' 金币');
          } else if (this.selected.source === 'board') {
            const gain = this.selfSim.recycleFromBoard(this.selected.col, this.selected.row);
            if (gain > 0) this.showToast('💰 卖掉单位 +' + gain + ' 金币');
          }
          this.selected = null;
        } else {
          this.showToast('把不需要的字牌或场上单位拖到这里即可卖掉换金币');
        }
        return;
      }

      if (hit.kind === 'bench') {
        if (this.selected && this.selected.source === 'board') {
          const res = this.selfSim.moveBoardToBench(this.selected.col, this.selected.row, hit.index);
          if (res.ok) {
            this.selected = null;
          } else if (res.reason) {
            this.showToast(res.reason);
          }
          return;
        }
        if (this.selected && this.selected.source === 'bench') {
          if (this.selected.index === hit.index) {
            this.selected = null;
          } else {
            this.selfSim.moveBenchToBench(this.selected.index, hit.index);
            this.selected = null;
          }
          return;
        }
        if (!this.selfSim.bench[hit.index]) {
          this.selected = null;
          return;
        }
        SHZ.sfx.clack();
        this.selected = { source: 'bench', index: hit.index };
        return;
      }

      if (hit.kind === 'self_cell') {
        if (this.selected) {
          if (this.selected.source === 'bench') {
            const res = this.selfSim.placeBenchCard(this.selected.index, hit.col, hit.row);
            if (res.ok) {
              this.selected = null;
            } else if (res.reason) {
              this.showToast(res.reason);
            }
            return;
          }
          if (this.selected.source === 'board') {
            if (this.selected.col === hit.col && this.selected.row === hit.row) {
              this.selected = null;
              return;
            }
            const res = this.selfSim.moveBoardUnit(this.selected.col, this.selected.row, hit.col, hit.row);
            if (res.ok) {
              this.selected = null;
              return;
            }
          }
        }

        const cell = this.selfSim.cells[hit.row][hit.col];
        const master = this.selfSim._resolveMasterUnit(cell);
        if (master) {
          SHZ.sfx.clack();
          this.selected = { source: 'board', col: master.col, row: master.row };
          if (pt) {
            const info = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
            if (info) this.inspect = Object.assign({ pinned: true }, info);
          }
        } else {
          this.selected = null;
          if (pt) {
            const info = this.renderer.buildInspectData(pt.x, pt.y, this._buildRenderState());
            if (info) this.inspect = Object.assign({ pinned: true }, info);
          }
        }
      }
    }

    _onTapActiveTalisman() {
      const sim = this.selfSim;
      if (!sim || !sim.activeTalisman) return;
      if (sim.talismanCd > 0) {
        this.showToast('【' + sim.activeTalisman.name + '】冷却还剩 ' + sim.talismanCd.toFixed(1) + ' 秒');
        return;
      }

      const tal = sim.activeTalisman;
      if (tal.target === 'enemy_unit' && this.targetingMode !== 'enemy_unit') {
        this.targetingMode = 'enemy_unit';
        this.targetingTimer = 5.0;
        this.showToast('🎯 点上方对手棋盘单位冰冻，或再点一次技能自动冰冻最强目标！');
        return;
      }
      if (tal.target === 'self_ranged' && this.targetingMode !== 'self_ranged') {
        this.targetingMode = 'self_ranged';
        this.targetingTimer = 5.0;
        this.showToast('🏹 点己方远程单位加射程，或再点一次技能自动加！');
        return;
      }

      this.targetingMode = null;
      this._executeActiveTalisman({});
    }

    _executeActiveTalisman(targetInfo) {
      const res = this.selfSim.castActiveTalisman(targetInfo);
      if (!res.ok) {
        if (res.reason) this.showToast(res.reason);
        return;
      }
      if (res.crossEvent) {
        if (this.mode === 'ai' && this.aiSim) {
          this.aiSim.applyIncomingCrossEvent(res.crossEvent);
        } else if (this.mode === 'pvp' && this.net) {
          this.net.send({ type: 'cross_event', ev: res.crossEvent }, true);
        }
      }
    }

    _sendEmote(text) {
      this.selfEmote = { text, ttl: 2.6 };
      SHZ.sfx.clack();
      if (this.mode === 'pvp' && this.net) {
        this.net.send({ type: 'emote', text }, false);
      } else if (this.mode === 'ai') {
        setTimeout(() => {
          const reply = SHZ.EMOTES[Math.floor(Math.random() * SHZ.EMOTES.length)].text;
          this.oppEmote = { text: reply, ttl: 2.6 };
        }, 650);
      }
    }

    // ==================== MATCH END & REMATCH ====================
    _finishMatch(isVictory, reasonText) {
      if (this.screen === 'ended') return;
      this.screen = 'ended';
      this._waitingRematch = false;
      this._peerRematchSeed = 0;

      if (isVictory) SHZ.sfx.victory();
      else SHZ.sfx.defeat();

      document.getElementById('endBadge').textContent = isVictory ? '🏆 对局胜利' : '🍂 遗憾落败';
      document.getElementById('endBadge').className = 'end-badge ' + (isVictory ? 'win' : 'lose');
      document.getElementById('endReason').textContent = reasonText;

      const sim = this.selfSim;
      document.getElementById('endStats').innerHTML =
        '<div>坚守波次：<strong>第 ' + (sim ? sim.wave : 1) + ' 波</strong></div>' +
        '<div>击败怪物：<strong>' + (sim ? sim.kills : 0) + ' 只</strong></div>' +
        '<div>在场神兽：<strong>' + (sim ? sim.countBeastsOnBoard() : 0) + ' 只</strong></div>';

      const btnRe = document.getElementById('btnRematch');
      btnRe.disabled = false;
      btnRe.textContent = this.mode === 'pvp' ? '🔄 同房再来一局' : '🔄 再战一局';
      document.getElementById('endRematchHint').textContent = '';

      this._showOverlay('panelEnd');
    }

    _requestRematch() {
      if (this.mode === 'ai') {
        this.startAIMatch();
        return;
      }
      this._waitingRematch = true;
      this.mySeedPart = randSeed32();
      const btnRe = document.getElementById('btnRematch');
      btnRe.disabled = true;
      btnRe.textContent = '⏳ 已准备，等待好友点击…';
      if (this.net) {
        this.net.send({ type: 'rematch_req', seedPart: this.mySeedPart }, true);
      }
      if (this._peerRematchSeed) {
        this._triggerPvPRematchNow();
      }
    }

    _triggerPvPRematchNow() {
      if (this.role === 'host') {
        const joint = (this.mySeedPart ^ (this._peerRematchSeed >>> 0)) >>> 0;
        const opts = {
          mapIndex: this.lobbyOpts.mapIndex >= 0 ? this.lobbyOpts.mapIndex : undefined,
          modifierId: this.lobbyOpts.modifierId,
          endless: this.lobbyOpts.endless
        };
        if (this.net) {
          this.net.send({
            type: 'match_init',
            hostId: this.myId,
            guestId: this.peerId,
            matchSeed: joint,
            opts
          }, true);
        }
        this._waitingRematch = false;
        this._enterDraftPhase(joint, opts);
      }
    }

    returnToLobby() {
      this._clearTimers();
      if (this.net) {
        this.net.disconnect(true);
        this.net = null;
      }
      this.screen = 'lobby';
      this.paused = false;
      this.selfSim = null;
      this.aiSim = null;
      this.inspect = null;
      this._updateUrlRoomParam('');
      this._showOverlay('panelLobby');
    }

    _clearTimers() {
      if (this.draftInterval) {
        clearInterval(this.draftInterval);
        this.draftInterval = null;
      }
      if (this.beaconInterval) {
        clearInterval(this.beaconInterval);
        this.beaconInterval = null;
      }
    }

    _showOverlay(activeId) {
      const ids = ['panelLobby', 'panelWaiting', 'panelDraft', 'panelEnd'];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (id === activeId) el.classList.remove('hidden');
        else el.classList.add('hidden');
      }
    }

    _hideAllOverlays() {
      this._showOverlay('');
    }

    showToast(text) {
      this.toast = { text, ttl: 2.5 };
    }

    _populateGuideModal(setup) {
      const box = document.getElementById('guideBody');
      if (!box) return;
      const activeIds = new Set((setup ? setup.roster : SHZ.BEASTS).map((b) => b.id));

      let html = '<div class="guide-sec">' +
        '<h4>🎯 玩法快速说明</h4>' +
        '<p>1. <strong>打怪掉金币，抽卡越买越贵</strong>：开局 10 金币（刚好抽首轮 5 张牌），打死一只小怪掉 <strong>1 金币</strong>。抽满 5 张牌按 10→16→24→34→46→60… 快速变贵（记得摆「钱田」产钱！）。普通武器图标 1~6 星攻击约 <strong>10→100</strong>，相同同星拖一起升星。</p>' +
        '<p>2. <strong>汉字牌拼 10 级神兽</strong>：只有神兽合成牌是汉字！按<strong>左字在左、右字在右</strong>横放两格即合体 1×2 神兽（1~10 级满级攻击约 <strong>50→200</strong>）；单放汉字会<strong>打瞌睡冒 zZZ</strong>。再抽到同名散字喂给神兽可<strong>直接升 2 级</strong>！</p>' +
        '<p>3. <strong>铲子挖岩石、场地抽卡区互换</strong>：深色凸起巨石不可放兵，抽到<strong>「铲子」</strong>拖过去即可挖成绿色空地（概率挖出金色<strong>★宝地</strong>，攻速+25%、升级翻倍）。场上任何单位都能随时<strong>拖回下方抽卡区或与抽卡区卡牌互换</strong>。</p>' +
        '<p>4. <strong>悬停/长按看说明</strong>：电脑鼠标移到任意格子/神兽/武器/怪物上（手机长按或点击空地/宝地），即可弹出清晰的属性与用途说明卡。</p>' +
        '</div>';

      html += '<div class="guide-sec"><h4>🐉 十二山海神兽合成表' + (setup ? '（高亮为本局登场6只）' : '') + '</h4><div class="beast-grid">';
      for (const b of SHZ.BEASTS) {
        const inMatch = activeIds.has(b.id);
        html += '<div class="beast-item ' + b.rarity + (inMatch ? ' active-roster' : ' dim-roster') + '">' +
          '<div class="bi-top"><span class="bi-chars">左「' + b.chars[0] + '」+ 右「' + b.chars[1] + '」</span>' +
          '<strong>' + b.name + '</strong><span class="bi-tag">' + (b.rarity === 'gold' ? '金色' : '紫色') + (inMatch && setup ? '·本局' : '') + '</span></div>' +
          '<div class="bi-skill"><b>' + b.skillName + '：</b>' + b.skillDesc + '</div>' +
          '</div>';
      }
      html += '</div></div>';

      html += '<div class="guide-sec"><h4>⚖ 无广告纯公平承诺</h4>' +
        '<p>全程零广告，双方共享完全一致的抽牌序列（铲子数量、神兽成对字牌、基础图标兵完全相同）、同一张地图、不限时同池选技能与免费基地免伤护盾。</p></div>';

      box.innerHTML = html;
    }
  }

  global.addEventListener('DOMContentLoaded', () => {
    SHZ.app = new GameApp();
  });
})(window);

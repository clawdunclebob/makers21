/**
 * LocalGameManager - Runs the game manager logic entirely in the browser.
 * No server or deepstream connection needed.
 * Mimics the deepstream client API (event.emit, event.subscribe, rpc.make)
 * so the rest of the game code works unchanged.
 */

const NPC_UPDATE_INTERVAL = 100;
const SIZE = 500;
const HEIGHT = SIZE * 0.4;
const GATE_SIZE = SIZE / 60;
const SPEED = SIZE / 10588;

const NPC_NAMES = [
  'Bot_Alpha', 'Bot_Bravo', 'Bot_Charlie', 'Bot_Delta', 'Bot_Echo',
  'Bot_Foxtrot', 'Bot_Golf', 'Bot_Hotel', 'Bot_India', 'Bot_Juliet',
  'Bot_Kilo', 'Bot_Lima', 'Bot_Mike', 'Bot_Nova', 'Bot_Oscar',
  'Bot_Papa', 'Bot_Quebec', 'Bot_Romeo', 'Bot_Sierra', 'Bot_Tango'
];

class NPC {
  constructor(nick, isRed) {
    this.nick = nick;
    this.isRed = isRed;
    const myGateZ = isRed ? -SIZE : SIZE;

    this.pos = {
      x: (Math.random() - 0.5) * SIZE * 0.5,
      y: HEIGHT * 0.3 + Math.random() * HEIGHT * 0.4,
      z: myGateZ * 0.9 + (Math.random() - 0.5) * SIZE * 0.2
    };
    this.dir = { x: 0, y: 0, z: isRed ? 1 : -1 };
    this.steerTimer = 0;
    this.wobble = { x: 0, y: 0 };
    this.holdingFlag = false;
  }

  update(delta) {
    const enemyGateZ = this.isRed ? SIZE : -SIZE;
    const homeGateZ = this.isRed ? -SIZE : SIZE;
    const gateY = HEIGHT / 2 + GATE_SIZE / 2;
    let targetX, targetY, targetZ;

    if (this.holdingFlag) {
      targetX = 0;
      targetY = gateY;
      targetZ = homeGateZ;
    } else {
      this.steerTimer -= delta;
      if (this.steerTimer <= 0) {
        this.wobble.x = (Math.random() - 0.5) * SIZE * 0.6;
        this.wobble.y = (Math.random() - 0.5) * HEIGHT * 0.3;
        this.steerTimer = 2000 + Math.random() * 3000;
      }
      targetX = this.wobble.x;
      targetY = gateY + this.wobble.y;
      targetZ = enemyGateZ;
    }

    const dx = targetX - this.pos.x;
    const dy = targetY - this.pos.y;
    const dz = targetZ - this.pos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

    if (dist > 1) {
      const steerRate = 0.03 * (delta / 16);
      this.dir.x += (dx / dist - this.dir.x) * steerRate;
      this.dir.y += (dy / dist - this.dir.y) * steerRate;
      this.dir.z += (dz / dist - this.dir.z) * steerRate;
    }

    const len = Math.sqrt(this.dir.x ** 2 + this.dir.y ** 2 + this.dir.z ** 2);
    if (len > 0.001) { this.dir.x /= len; this.dir.y /= len; this.dir.z /= len; }

    this.pos.x += this.dir.x * SPEED * delta;
    this.pos.y += this.dir.y * SPEED * delta;
    this.pos.z += this.dir.z * SPEED * delta;

    // Soft bounce at bounds
    if (this.pos.x < -SIZE / 2 + 10) { this.pos.x = -SIZE / 2 + 10; this.dir.x = Math.abs(this.dir.x) * 0.5; }
    if (this.pos.x > SIZE / 2 - 10) { this.pos.x = SIZE / 2 - 10; this.dir.x = -Math.abs(this.dir.x) * 0.5; }
    if (this.pos.y < 10) { this.pos.y = 10; this.dir.y = Math.abs(this.dir.y) * 0.3; }
    if (this.pos.y > HEIGHT - 10) { this.pos.y = HEIGHT - 10; this.dir.y = -Math.abs(this.dir.y) * 0.3; }
    if (this.pos.z < -SIZE + 10) { this.pos.z = -SIZE + 10; this.dir.z = Math.abs(this.dir.z) * 0.5; }
    if (this.pos.z > SIZE - 10) { this.pos.z = SIZE - 10; this.dir.z = -Math.abs(this.dir.z) * 0.5; }
  }

  getPositionData() {
    return {
      type: "pos",
      nick: this.nick,
      moving: true,
      pos: {
        x: Math.round(this.pos.x * 100) / 100,
        y: Math.round(this.pos.y * 100) / 100,
        z: Math.round(this.pos.z * 100) / 100
      },
      dir: {
        x: Math.round(this.dir.x * 10000) / 10000,
        y: Math.round(this.dir.y * 10000) / 10000,
        z: Math.round(this.dir.z * 10000) / 10000
      }
    };
  }
}

/**
 * FakeDeepstreamClient - Mimics the deepstream client API for local play.
 * Supports event.emit/subscribe and rpc.make with an embedded game manager.
 */
export class LocalDeepstreamClient {
  constructor() {
    this._subscribers = {}; // eventName → [handler, ...]
    this._uid = 'local-' + Math.random().toString(36).slice(2, 10);
    this._state = null; // will be set after init
    this._errorHandlers = [];
    this._stateHandlers = [];

    // Game manager state
    this.npcCount = 0;
    this.npcs = [];
    this.tidNpcUpdate = 0;

    this.managerState = {
      started: false,
      ready: false,
      red: [],
      blue: [],
      clients: [],
      redHolder: null,
      blueHolder: null,
      winnerNick: null,
      winnerIsRed: false
    };

    // Deepstream-compatible API surface
    this.event = {
      subscribe: (name, handler) => {
        if (!this._subscribers[name]) this._subscribers[name] = [];
        this._subscribers[name].push(handler);
      },
      unsubscribe: (name, handler) => {
        if (!this._subscribers[name]) return;
        this._subscribers[name] = this._subscribers[name].filter(h => h !== handler);
      },
      emit: (name, data) => {
        const handlers = this._subscribers[name];
        if (handlers) {
          // Use setTimeout to mimic async network delivery
          setTimeout(() => {
            for (const h of handlers) {
              try { h(data); } catch (e) { console.error('Local event handler error:', e); }
            }
          }, 0);
        }
      }
    };

    this.rpc = {
      make: (rpcName, data, callback) => {
        // Process RPC locally
        setTimeout(() => {
          const res = { send: (result) => callback(null, result) };
          this._handleRpc(data, res);
        }, 0);
      }
    };
  }

  // Deepstream client API compatibility
  getUid() { return this._uid; }

  on(eventName, handler) {
    if (eventName === 'error') this._errorHandlers.push(handler);
    if (eventName === 'connectionStateChanged') {
      this._stateHandlers.push(handler);
      // Immediately report as connected
      setTimeout(() => handler('OPEN'), 0);
    }
  }

  login() {
    return Promise.resolve({ success: true });
  }

  close() {
    // Stop NPCs
    if (this.tidNpcUpdate) {
      clearInterval(this.tidNpcUpdate);
      this.tidNpcUpdate = 0;
    }
  }

  // ========== Game Manager Logic (runs in-browser) ==========

  _handleRpc(data, res) {
    switch (data.type) {
      case 'online':
        this._onOnline(data, res);
        break;
      case 'join':
        this._onJoin(data, res);
        break;
      case 'leave':
        this._onLeave(data, res);
        break;
      case 'start':
        this._onStart(data, res);
        break;
      case 'gatePass':
        this._onGatePass(data, res);
        break;
      case 'flagDrop':
        this._onFlagDrop(data, res);
        break;
      case 'reset':
        this._resetGame();
        this.managerState.needReset = true;
        this._tellState();
        this.managerState.needReset = false;
        res.send('ok');
        break;
      case 'setNpcCount':
        this.npcCount = Math.max(0, Math.min(20, data.count || 0));
        console.log('Local NPC count set to', this.npcCount);
        res.send('ok');
        break;
      case 'passFlag':
        this._onPassFlag(data, res);
        break;
      default:
        res.send('unknown RPC type: ' + data.type);
    }
  }

  _tellState() {
    this.event.emit('mngr', {
      type: 'state',
      state: { ...this.managerState }
    });
  }

  _setReady() {
    // In local mode, ready as soon as at least one player joined
    const totalPlayers = this.managerState.red.length + this.managerState.blue.length;
    this.managerState.ready = totalPlayers > 0;
  }

  _resetGame() {
    this.managerState = {
      started: false,
      ready: false,
      red: [],
      blue: [],
      clients: [],
      redHolder: null,
      blueHolder: null,
      winnerNick: null,
      winnerIsRed: false
    };
    this.npcs = [];
    if (this.tidNpcUpdate) {
      clearInterval(this.tidNpcUpdate);
      this.tidNpcUpdate = 0;
    }
  }

  _onOnline(data, res) {
    res.send({ status: 'ok', state: this.managerState });
  }

  _onJoin(data, res) {
    if (this.managerState.started) {
      return res.send('cant join, game already started');
    }
    const add = data.isRed ? this.managerState.red : this.managerState.blue;
    const rmv = data.isRed ? this.managerState.blue : this.managerState.red;

    if (add.includes(data.nick)) {
      res.send(`nickname [${data.nick}] is in use, please try another`);
      return;
    }
    add.push(data.nick);
    const idx = rmv.indexOf(data.nick);
    if (idx > -1) rmv.splice(idx, 1);

    res.send('ok');
    this._setReady();
    this._tellState();
  }

  _onLeave(data, res) {
    if (this.managerState.started) {
      return res.send('cant leave, game already started');
    }
    const rmv = data.isRed ? this.managerState.red : this.managerState.blue;
    const idx = rmv.indexOf(data.nick);
    if (idx > -1) rmv.splice(idx, 1);
    res.send('ok');
    this._setReady();
    this._tellState();
  }

  _onStart(data, res) {
    if (this.managerState.started) {
      res.send('Sorry, game already started!');
      return;
    }
    res.send('ok');

    // Spawn NPCs
    this._startNpcs();

    const dt = new Date();
    dt.setSeconds(dt.getSeconds() + 4, 0);

    this.managerState.started = true;
    this.managerState.startedBy = data.nick;
    this.managerState.startTs = dt.getTime();
    this.managerState.winnerNick = null;
    this.managerState.winnerIsRed = false;
    this._tellState();
  }

  _startNpcs() {
    if (this.npcCount <= 0) return;
    const count = Math.min(this.npcCount, NPC_NAMES.length);
    const perTeam = Math.floor(count / 2);
    let nameIdx = 0;

    for (let i = 0; i < perTeam; i++) {
      const nick = NPC_NAMES[nameIdx++];
      this.npcs.push(new NPC(nick, true));
      this.managerState.red.push(nick);
    }
    for (let i = 0; i < perTeam; i++) {
      const nick = NPC_NAMES[nameIdx++];
      this.npcs.push(new NPC(nick, false));
      this.managerState.blue.push(nick);
    }
    if (count > perTeam * 2) {
      const nick = NPC_NAMES[nameIdx++];
      const addToRed = this.managerState.red.length <= this.managerState.blue.length;
      this.npcs.push(new NPC(nick, addToRed));
      (addToRed ? this.managerState.red : this.managerState.blue).push(nick);
    }

    console.log(`Local: started ${this.npcs.length} NPCs`);

    let lastUpdate = Date.now();
    this.tidNpcUpdate = setInterval(() => {
      const now = Date.now();
      const delta = now - lastUpdate;
      lastUpdate = now;

      for (const npc of this.npcs) {
        npc.holdingFlag = (this.managerState.redHolder === npc.nick || this.managerState.blueHolder === npc.nick);
        npc.update(delta);

        // Broadcast position through local event system
        this.event.emit('player', npc.getPositionData());

        // Check flag capture
        if (!npc.holdingFlag) {
          const enemyGateZ = npc.isRed ? SIZE : -SIZE;
          const gateY = HEIGHT / 2 + GATE_SIZE / 2;
          const dist = Math.sqrt(npc.pos.x ** 2 + (npc.pos.y - gateY) ** 2 + (npc.pos.z - enemyGateZ) ** 2);
          const flagHolder = npc.isRed ? 'blueHolder' : 'redHolder';
          if (dist < SPEED * 200 && !this.managerState[flagHolder]) {
            this.managerState[flagHolder] = npc.nick;
            console.log('Local NPC captured flag!', npc.nick);
            this._tellState();
          }
        }

        // Check flag return (win)
        if (npc.holdingFlag) {
          const homeGateZ = npc.isRed ? -SIZE : SIZE;
          const gateY = HEIGHT / 2 + GATE_SIZE / 2;
          const dist = Math.sqrt(npc.pos.x ** 2 + (npc.pos.y - gateY) ** 2 + (npc.pos.z - homeGateZ) ** 2);
          if (dist < SPEED * 200) {
            this.managerState.winnerNick = npc.nick;
            this.managerState.winnerIsRed = npc.isRed;
            console.log('Local NPC winner!', npc.nick);
            this._tellState();
          }
        }
      }
    }, NPC_UPDATE_INTERVAL);
  }

  _onGatePass(data, res) {
    if (data.winGate) {
      this.managerState.winnerNick = data.nick;
      this.managerState.winnerIsRed = (data.isRed === true);
      res.send('ok');
      this._tellState();
      return;
    }
    const flagHolder = data.isRed ? 'blueHolder' : 'redHolder';
    if (!this.managerState[flagHolder]) {
      this.managerState[flagHolder] = data.nick;
      res.send('ok');
      this._tellState();
    } else {
      res.send(`${this.managerState[flagHolder]} has already captured the flag`);
    }
  }

  _onFlagDrop(data, res) {
    const flagHolder = data.isRed ? 'blueHolder' : 'redHolder';
    if (this.managerState[flagHolder] === data.nick) {
      this.managerState[flagHolder] = null;
      res.send('ok');
      this._tellState();
    } else {
      res.send(`The flag is not held by [${data.nick}] to drop`);
    }
  }

  _onPassFlag(data, res) {
    const flagHolder = data.isRed ? 'blueHolder' : 'redHolder';
    if (this.managerState[flagHolder] !== data.nick) {
      res.send(`the flag is not held by [${data.nick}] to pass`);
      return;
    }
    this.managerState[flagHolder] = data.targetNick;
    res.send('ok');
    this._tellState();
  }
}

export default LocalDeepstreamClient;

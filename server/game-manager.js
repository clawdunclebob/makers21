const NPC_UPDATE_INTERVAL = 100; // ms, matches config.updateInterval
const SIZE = 500;
const HEIGHT = SIZE * 0.4; // 200
const GATE_SIZE = SIZE / 60;
const SPEED = SIZE / 10588; // matches config.distancePerMS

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

    // Start near own gate with some randomness
    const homeGateZ = isRed ? SIZE : -SIZE; // red starts near blue gate side? no — red team's home gate is at z=-500
    // Actually: red gate at z=-SIZE, blue gate at z=+SIZE
    // Players start near their OWN gate and fly toward enemy gate
    const myGateZ = isRed ? -SIZE : SIZE;

    this.pos = {
      x: (Math.random() - 0.5) * SIZE * 0.5,
      y: HEIGHT * 0.3 + Math.random() * HEIGHT * 0.4,
      z: myGateZ * 0.9 + (Math.random() - 0.5) * SIZE * 0.2
    };

    // Direction: toward enemy gate
    this.dir = { x: 0, y: 0, z: isRed ? 1 : -1 };

    // AI state
    this.state = 'roam'; // roam, attack, retreat
    this.steerTimer = 0;
    this.wobble = { x: 0, y: 0 }; // random offset for variety
    this.holdingFlag = false;
  }

  update(delta, gameState) {
    const enemyGateZ = this.isRed ? SIZE : -SIZE;
    const homeGateZ = this.isRed ? -SIZE : SIZE;
    const gateY = HEIGHT / 2 + GATE_SIZE / 2;

    // Determine target based on state
    let targetX, targetY, targetZ;

    if (this.holdingFlag) {
      // Go home with flag
      targetX = 0;
      targetY = gateY;
      targetZ = homeGateZ;
    } else {
      // Head toward enemy gate with some wander
      this.steerTimer -= delta;
      if (this.steerTimer <= 0) {
        this.wobble.x = (Math.random() - 0.5) * SIZE * 0.6;
        this.wobble.y = (Math.random() - 0.5) * HEIGHT * 0.3;
        this.steerTimer = 2000 + Math.random() * 3000; // re-steer every 2-5 sec
      }
      targetX = this.wobble.x;
      targetY = gateY + this.wobble.y;
      targetZ = enemyGateZ;
    }

    // Steer toward target
    const dx = targetX - this.pos.x;
    const dy = targetY - this.pos.y;
    const dz = targetZ - this.pos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

    if (dist > 1) {
      const targetDir = { x: dx / dist, y: dy / dist, z: dz / dist };
      const steerRate = 0.03 * (delta / 16);
      this.dir.x += (targetDir.x - this.dir.x) * steerRate;
      this.dir.y += (targetDir.y - this.dir.y) * steerRate;
      this.dir.z += (targetDir.z - this.dir.z) * steerRate;
    }

    // Normalize direction
    const len = Math.sqrt(this.dir.x * this.dir.x + this.dir.y * this.dir.y + this.dir.z * this.dir.z);
    if (len > 0.001) {
      this.dir.x /= len;
      this.dir.y /= len;
      this.dir.z /= len;
    }

    // Move forward
    this.pos.x += this.dir.x * SPEED * delta;
    this.pos.y += this.dir.y * SPEED * delta;
    this.pos.z += this.dir.z * SPEED * delta;

    // Clamp to bounds with soft bounce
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

class GameManager /*extends THREE.EventDispatcher*/ {
    //////////////////////////////////////////////////////////
    constructor(deepStream){
      this.client = deepStream;
      this.npcCount = 0; // requested NPC count
      this.resetState();
      this.init();
    }
    //////////////////////////////////////////////////////////
    resetState(){
      this.state = {
        started:false, // playing now
        ready:false, // enough players are connected
        red:[],
        blue:[],
        clients:[],
        redHolder:null,
        blueHolder:null,
        winnerNick:null,
        winnerIsRed:false
      };
      // reset NPCs
      this.npcs = [];
      if(this.tidNpcUpdate){
        clearInterval(this.tidNpcUpdate);
        this.tidNpcUpdate = 0;
      }
      // reset activity tracking
      this.lastActivity = {};
    }
    //////////////////////////////////////////////////////////
    startNpcs(){
      if(this.npcCount <= 0) return;
      const count = Math.min(this.npcCount, NPC_NAMES.length);
      const perTeam = Math.floor(count / 2);
      let nameIdx = 0;

      // Add to red team
      for(let i = 0; i < perTeam; i++){
        const nick = NPC_NAMES[nameIdx++];
        this.npcs.push(new NPC(nick, true));
        this.state.red.push(nick);
      }
      // Add to blue team
      for(let i = 0; i < perTeam; i++){
        const nick = NPC_NAMES[nameIdx++];
        this.npcs.push(new NPC(nick, false));
        this.state.blue.push(nick);
      }
      // If odd count, add one more to smaller team
      if(count > perTeam * 2){
        const nick = NPC_NAMES[nameIdx++];
        const addToRed = this.state.red.length <= this.state.blue.length;
        this.npcs.push(new NPC(nick, addToRed));
        (addToRed ? this.state.red : this.state.blue).push(nick);
      }

      console.log(`Started ${this.npcs.length} NPCs`);

      // Start NPC update loop
      this.lastNpcUpdate = Date.now();
      this.tidNpcUpdate = setInterval(() => {
        const now = Date.now();
        const delta = now - this.lastNpcUpdate;
        this.lastNpcUpdate = now;

        for(const npc of this.npcs){
          // Update flag holding state from game state
          npc.holdingFlag = (this.state.redHolder === npc.nick || this.state.blueHolder === npc.nick);

          npc.update(delta, this.state);

          // Broadcast position
          this.client.event.emit('player', npc.getPositionData());

          // Check gate pass for NPCs holding flag
          if(npc.holdingFlag){
            const homeGateZ = npc.isRed ? -SIZE : SIZE;
            const gateY = HEIGHT / 2 + GATE_SIZE / 2;
            const dx = npc.pos.x - 0; // gates at x=0
            const dy = npc.pos.y - gateY;
            const dz = npc.pos.z - homeGateZ;
            const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
            if(dist < SPEED * 200){ // same as config.gatePassDistance
              // NPC wins!
              this.state.winnerNick = npc.nick;
              this.state.winnerIsRed = npc.isRed;
              console.log('NPC winner!', npc.nick);
              this.tellState();
            }
          }

          // Check gate capture for NPCs (enemy gate)
          if(!npc.holdingFlag){
            const enemyGateZ = npc.isRed ? SIZE : -SIZE;
            const gateY = HEIGHT / 2 + GATE_SIZE / 2;
            const dx = npc.pos.x;
            const dy = npc.pos.y - gateY;
            const dz = npc.pos.z - enemyGateZ;
            const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
            const flagHolder = npc.isRed ? 'blueHolder' : 'redHolder';
            if(dist < SPEED * 200 && !this.state[flagHolder]){
              // NPC captures flag
              this.state[flagHolder] = npc.nick;
              console.log('NPC captured flag!', npc.nick);
              this.tellState();
            }
          }
        }
      }, NPC_UPDATE_INTERVAL);
    }
    //////////////////////////////////////////////////////////
    reset(){
      this.resetState();
      this.state.needReset = true;
      this.tellState();
      this.state.needReset = false;
    }
    //////////////////////////////////////////////////////////
    init(){
      this.client.rpc.provide('client', this.onClient.bind(this));

      // Track player activity for disconnect detection
      this.lastActivity = {}; // nick → timestamp
      this.client.event.subscribe('player', (data) => {
        if (data.nick) {
          this.lastActivity[data.nick] = Date.now();
        }
      });

      // Check for disconnected flag holders every 5 seconds
      this.tidDisconnectCheck = setInterval(() => {
        if (!this.state.started) return;
        const now = Date.now();
        const timeout = 10000; // 10 seconds

        for (const flagHolder of ['redHolder', 'blueHolder']) {
          const nick = this.state[flagHolder];
          if (nick && this.lastActivity[nick] && (now - this.lastActivity[nick] > timeout)) {
            console.log(`Auto-dropping flag: ${nick} inactive for ${timeout}ms`);
            this.state[flagHolder] = null;
            this.tellState();
          }
        }
      }, 5000);
    }
    //////////////////////////////////////////////////////////
    onClient(data, res){
      //console.log('onClient', data.type);
      switch(data.type){
        case 'online':
          this.onOnline(data, res);
          break;
        case 'join':
          this.onJoin(data, res);
          break;
        case 'leave':
          this.onLeave(data, res);
          break;
        case 'start':
          this.onStart(data, res);
          break;
        case 'gatePass':
          this.onGatePass(data, res);
          break;
        case 'flagDrop':
          this.onFlagDrop(data, res);
          break;
        case 'reset':
          this.reset();
          res.send('ok');
          break;
        case 'setNpcCount':
          this.npcCount = Math.max(0, Math.min(20, data.count || 0));
          console.log('NPC count set to', this.npcCount);
          res.send('ok');
          break;
        case 'passFlag':
          this.onPassFlag(data, res);
          break;
      }

    }
    //////////////////////////////////////////////////////////
    tellState(){
      //console.log('tell state');
      this.client.event.emit('mngr',{
        type:"state",
        state:this.state
      });
    }
    //////////////////////////////////////////////////////////
    onStart(data, res){
      if(this.state.started){
        res.send('Sorry, game already started!');
        return;
      }
      // AMI create obstacles here and return

      res.send('ok');

      let dt = new Date();
      dt.setSeconds( dt.getSeconds() + 4, 0 );
      console.log('game start time:',dt.toISOString());

      // Spawn NPCs before marking started
      this.startNpcs();

      this.state.started = true;
      this.state.startedBy = data.nick;
      this.state.startTs = dt.getTime();
      this.state.winnerNick = null;
      this.state.winnerIsRed =false;
      this.tellState();

      // UPDATE VIA STATE
      // deepStream.sendEvent('mngr',{
      //   type:"startGame",
      //   ts:dt.getTime()
      // });
    }
    //////////////////////////////////////////////////////////
    onOnline(data, res){
      //console.log("onOnline",data, res);
      if(!this.state.clients.includes(res.correlationId)){
        //console.log('+++add CLIENT ID', res.correlationId);
        this.state.clients.push(res.correlationId);
      }
      res.send({status:'ok',state:this.state});
      //this.tellState(); - NO NEED
    }
    setReady(){
      // if team size is equal on both size and > 0
      this.state.ready = this.state.red.length > 0 && (this.state.red.length == this.state.blue.length);
    }
    //////////////////////////////////////////////////////////
    onJoin(data, res){
      console.log("onJoin",data);
      // game already started
      if(this.state.started){
        return res.send('cant join, game already started');
      }
      // add to team
      let add = data.isRed? this.state.red : this.state.blue;
      let rmv = data.isRed? this.state.blue : this.state.red;
      // add nick
      if(!add.includes(data.nick)){
        add.push(data.nick);
      }// else reject nickname
      else{
        res.send(`nickname [${data.nick}] is in use, please try another`);
        return;
      }
      // remove
      const index = rmv.indexOf(data.nick);
      if(index > -1){
        rmv.splice(index, 1);
      }
      res.send('ok');
      this.setReady();
      this.tellState();
    }
    //////////////////////////////////////////////////////////
    onLeave(data, res){
      console.log("onLeave",data);
      // game already started
      if(this.state.started){
        return res.send('cant leave, game already started');
      }
      // add to team
      let rmv = data.isRed? this.state.red : this.state.blue;
      // add nick
      const index = rmv.indexOf(data.nick);
      if(index > -1){
        rmv.splice(index, 1);
      }
      res.send('ok');
      this.setReady();
      this.tellState();
    }
    //////////////////////////////////////////////////////////
    setFlagHolder(flagHolder, nick, res){
      this.state[flagHolder] = nick;
      res.send('ok');
      // update everyone via state
      this.tellState();
    }
    //////////////////////////////////////////////////////////
    onGatePass(data, res){
      // win
      if(data.winGate){
        this.state.winnerNick = data.nick;
        this.state.winnerIsRed = (data.isRed == true);
        console.log('winnerNick!',this.state.winnerNick);
        console.log('winnerIsRed!',this.state.winnerIsRed);
        res.send('ok');
        this.tellState();
        return;
      }

      const flagHolder = data.isRed? 'blueHolder':'redHolder';
      // flag is captured
      if(!this.state[flagHolder]){
        this.setFlagHolder(flagHolder, data.nick, res);
      }else{
        res.send(`${this.state[flagHolder]} has already captured the flag`);
      }
    }
    //////////////////////////////////////////////////////////
    onFlagDrop(data, res){
      const flagHolder = data.isRed? 'blueHolder':'redHolder';
      // flag is dropped - assset dropper is indeed the holder
      if(this.state[flagHolder] === data.nick){
        this.setFlagHolder(flagHolder, null, res);
      }else{
        res.send(`The flag is not held by [${data.nick}] to drop`);
      }
    }
    //////////////////////////////////////////////////////////
    onPassFlag(data, res){
      // make sure requestor is holding the flagHolder
      const flagHolder = data.isRed? 'blueHolder':'redHolder';
      if(this.state[flagHolder] !== data.nick){
        res.send(`${this.state[flagHolder]} the flag is not held by [${data.nick}] to pass`);
        return;
      }
      this.setFlagHolder(flagHolder, data.targetNick, res);
    }
  }



  module.exports = {
    GameManager
  }
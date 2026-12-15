import Peer from 'peerjs';

/**
 * 2-Player WebRTC Link Multiplayer via PeerJS
 * - Host clicks "Challenge Friend" -> creates random room ID & shareable ?room=ID URL (plays White)
 * - Opponent opens ?room=ID -> auto-joins as Black over WebRTC DataChannel
 * - Sends compact 4-char UCI moves (plus optional 5th promotion char e.g. e7e8q)
 * - Both sides strictly validate moves via chess.js
 */

function randomRoomId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let token = '';
  for (let i = 0; i < 6; i++) {
    token += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `tc-${token}`;
}

export class MultiplayerClient {
  constructor({ onStatus, onConnected, onMove, onReset, onDisconnected, onError }) {
    this.onStatus = onStatus;
    this.onConnected = onConnected;
    this.onMove = onMove;
    this.onReset = onReset;
    this.onDisconnected = onDisconnected;
    this.onError = onError;

    this.peer = null;
    this.conn = null;
    this.roomId = null;
    this.role = null; // 'host' (White) | 'guest' (Black)
    this.myColor = null; // 'w' | 'b'
    this.connected = false;
  }

  /**
   * Create a new challenge room as White and return the shareable invite URL.
   */
  hostRoom() {
    this.disconnect();
    this.roomId = randomRoomId();
    this.role = 'host';
    this.myColor = 'w';
    const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${this.roomId}`;

    this._emitStatus('hosting', `Room ${this.roomId} — waiting for opponent...`);
    this.peer = new Peer(this.roomId, { debug: 0 });

    this.peer.on('open', () => {
      this._emitStatus('hosting', `Room ${this.roomId} ready — share link to play`);
    });

    this.peer.on('connection', (conn) => {
      if (this.conn && this.conn.open) {
        conn.close();
        return;
      }
      this._attachConnection(conn);
    });

    this.peer.on('error', (err) => {
      this._emitError(err?.message || 'PeerJS host error');
    });

    return { roomId: this.roomId, inviteUrl };
  }

  /**
   * Auto-join an existing room from ?room=ID as Black.
   */
  joinRoom(roomId) {
    this.disconnect();
    this.roomId = roomId;
    this.role = 'guest';
    this.myColor = 'b';

    this._emitStatus('connecting', `Joining room ${roomId} as Black...`);
    this.peer = new Peer(undefined, { debug: 0 });

    this.peer.on('open', () => {
      const conn = this.peer.connect(roomId, { reliable: true });
      this._attachConnection(conn);
    });

    this.peer.on('error', (err) => {
      this._emitError(err?.message || 'Unable to connect to room');
    });
  }

  _attachConnection(conn) {
    this.conn = conn;

    conn.on('open', () => {
      this.connected = true;
      const sideLabel = this.myColor === 'w' ? 'White' : 'Black';
      this._emitStatus('connected', `Connected (${this.roomId}) — You play ${sideLabel}`);
      if (this.onConnected) {
        this.onConnected({ roomId: this.roomId, myColor: this.myColor, role: this.role });
      }
    });

    conn.on('data', (payload) => {
      if (!payload) return;
      // Accept either raw 4-5 char UCI string or structured object
      if (typeof payload === 'string') {
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(payload) && this.onMove) {
          this.onMove(payload);
        }
        return;
      }
      if (payload.type === 'move' && typeof payload.uci === 'string') {
        if (this.onMove) this.onMove(payload.uci);
      } else if (payload.type === 'reset') {
        if (this.onReset) this.onReset();
      }
    });

    conn.on('close', () => {
      this.connected = false;
      this._emitStatus('disconnected', 'Opponent disconnected');
      if (this.onDisconnected) this.onDisconnected();
    });

    conn.on('error', (err) => {
      this._emitError(err?.message || 'WebRTC data channel error');
    });
  }

  /**
   * Send a validated 4-char UCI move (plus promotion char if any) over WebRTC.
   */
  sendMove(uci) {
    if (!this.conn || !this.conn.open) return false;
    this.conn.send({ type: 'move', uci });
    return true;
  }

  sendReset() {
    if (!this.conn || !this.conn.open) return false;
    this.conn.send({ type: 'reset' });
    return true;
  }

  disconnect() {
    this.connected = false;
    if (this.conn) {
      try { this.conn.close(); } catch { /* ignore */ }
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch { /* ignore */ }
      this.peer = null;
    }
    this.roomId = null;
    this.role = null;
    this.myColor = null;
  }

  _emitStatus(state, message) {
    if (this.onStatus) this.onStatus(state, message);
  }

  _emitError(message) {
    this._emitStatus('error', message);
    if (this.onError) this.onError(message);
  }
}

import v8 from "node:v8";

// What jsdom leaves out of a browser and the reference host (tests/live-room/host) needs.
globalThis.structuredClone ??= (value) => v8.deserialize(v8.serialize(value));

if (!globalThis.Headers) {
  class SimpleHeaders {
    constructor(init = {}) {
      this._map = new Map();
      if (init instanceof SimpleHeaders) {
        for (const [k, v] of init._map) this._map.set(k, v);
      } else if (init && typeof init === "object") {
        for (const [k, v] of Object.entries(init)) {
          if (v !== undefined) this._map.set(String(k).toLowerCase(), String(v));
        }
      }
    }
    get(name) {
      return this._map.get(String(name).toLowerCase()) ?? null;
    }
    set(name, value) {
      this._map.set(String(name).toLowerCase(), String(value));
    }
    has(name) {
      return this._map.has(String(name).toLowerCase());
    }
  }
  globalThis.Headers = SimpleHeaders;
}

if (!globalThis.Request) {
  class SimpleRequest {
    constructor(input, init = {}) {
      this.url = String(input);
      this.method = String(init.method ?? "GET").toUpperCase();
      this.headers = new globalThis.Headers(init.headers);
      this._body = init.body === undefined ? "" : String(init.body);
    }
    async text() {
      return this._body;
    }
    async json() {
      return JSON.parse(this._body);
    }
    clone() {
      return new SimpleRequest(this.url, {
        method: this.method,
        headers: this.headers,
        body: this._body,
      });
    }
  }
  globalThis.Request = SimpleRequest;
}

if (!globalThis.Response) {
  class SimpleResponse {
    constructor(body = "", init = {}) {
      this._body = body === undefined || body === null ? "" : String(body);
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.headers = new globalThis.Headers(init.headers);
    }
    async text() {
      return this._body;
    }
    async json() {
      return JSON.parse(this._body);
    }
    clone() {
      return new SimpleResponse(this._body, {
        status: this.status,
        headers: this.headers,
      });
    }
  }
  globalThis.Response = SimpleResponse;
}

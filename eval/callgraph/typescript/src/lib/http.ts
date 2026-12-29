export interface Transport {
  send(path: string): Promise<string>;
}

export class FetchTransport implements Transport {
  async send(path: string) {
    const res = await fetch(path); // -> external
    return res.text(); // -> external
  }
}

export class Client {
  constructor(private transport: Transport = new FetchTransport()) {} // -> src/lib/http.ts::FetchTransport

  get(path: string) {
    return this.request(path); // -> src/lib/http.ts::Client.request
  }

  private request = (path: string) => {
    return this.transport.send(path); // -> src/lib/http.ts::Transport.send | src/lib/http.ts::FetchTransport.send
  };
}

export const createClient = (): Client => new Client(); // -> src/lib/http.ts::Client

import { createClient, Client } from "./http";

class Base {
  protected cache = new Map<string, string>(); // -> external
  load(key: string) {
    return this.cache.get(key); // -> external
  }
}

export default class Store extends Base {
  private client: Client = createClient(); // -> src/lib/http.ts::createClient

  load(key: string) {
    const hit = super.load(key); // -> src/lib/store.ts::Base.load
    return hit ?? this.fetchKey(key); // -> src/lib/store.ts::Store.fetchKey
  }

  private async fetchKey(key: string) {
    const { client } = this;
    await client.get(key); // -> src/lib/http.ts::Client.get
    return this.client.get(`/keys/${key}`); // -> src/lib/http.ts::Client.get
  }
}

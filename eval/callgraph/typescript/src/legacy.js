const { parse, format: fmt } = require("./lib/dates");
const http = require("./lib/http");

function run(parse) {
  parse("shadowed"); // -> none
}

function start() {
  parse("x"); // -> src/lib/dates.ts::parse
  fmt(new Date()); // -> src/lib/dates.ts::format
  run(parse); // -> src/legacy.js::run
  const client = http.createClient(); // -> src/lib/http.ts::createClient
  client.get("/"); // -> src/lib/http.ts::Client.get
  JSON.parse("{}"); // -> external
}

module.exports = { start, stop: () => start() }; // -> src/legacy.js::start

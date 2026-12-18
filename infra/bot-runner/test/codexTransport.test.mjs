import assert from "node:assert/strict";
import { test } from "node:test";
import { sendCodex, transportFetch, server } from "../src/codexTransport.js";
import { injectFetch } from "../src/egressPlan.js";
import { runInNewContext } from "node:vm";
import { PassThrough } from "node:stream";

const base = "https://chatgpt.com/backend-api/";
const headers = { authorization: "Bearer fake-test", "chatgpt-account-id": "example" };

test("a rejected Codex request preserves its body and logs only known categories", async t => {
  const logs = [];
  t.mock.method(console, "log", value => logs.push(JSON.parse(value)));
  for (const [error, expected] of [
    [{code:"context_length_exceeded",message:"private@example.org"},"context"],
    [{code:"invalid_encrypted_content",message:"secret"},"encrypted"],
    [{code:"private",type:"invalid_request_error",param:"input[3].private",message:"secret"},"input"],
    [{code:"private",message:"secret"},"other"],
    [{code:"context_length_exceeded",message:"x".repeat(9000)},"other"],
  ]) {
    const body = JSON.stringify({error});
    const env = { BOT_RUNNER_DO: {
      idFromName: name => name,
      get: () => ({ fetch: async () => new Response(body, {status:400,headers:{"Content-Type":"application/json"}}) }),
    }};
    const reply = await sendCodex(env,new Request(base+"codex/responses",{headers,method:"POST"}));
    assert.equal(await reply.text(),body);
    assert.deepEqual(logs.pop(), {worker:"bot-runner",event:"codex_response",status:400,compact:false,reason:expected});
  }
});

test("only supported calls reach a separate object per account without credentials in its name", async () => {
  const names = [];
  const env = { BOT_RUNNER_DO: {
    idFromName(name) { names.push(name); return name; },
    get() { return { fetch: async req => Response.json({url:req.url, account:req.headers.get("chatgpt-account-id")}) }; },
  }};
  for (const path of ["wham/accounts/check","codex/models?client_version=0.177.4"]) {
    const response = await sendCodex(env, new Request(base+path, {headers}));
    assert.equal((await response.json()).url, "http://transport/backend-api/"+path);
  }
  const props = { host:"chatgpt.com", header:"Authorization", value:"Bearer fake-test", codexAccount:"another", route:"us" };
  const reply = await injectFetch(new Request(base+"codex/responses",{method:"POST",body:"sample"}), props, req => sendCodex(env,req));
  assert.equal((await reply.json()).account, "another");
  assert.equal(names[0], names[1]);
  assert.notEqual(names[0], names[2]);
  assert.match(names[0], /^codex-transport:v1:[a-f0-9]{64}$/);
  for (const path of ["codex/responses","conversations","codex/models/other","codex/%2fmodels"]) {
    assert.equal((await sendCodex(env,new Request(base+path,{headers}))).status,400);
  }
  assert.equal(names.length,3);
});

test("a fresh transport starts without secrets or snapshot and retries only readiness", async () => {
  let checks = 0, calls = 0;
  const box = {
    start(options) {
      assert.deepEqual(options, {enableInternet:true,entrypoint:["node","-e",server]});
      assert.ok(!server.includes("fake-test"));
    },
    monitor: async () => {}, setInactivityTimeout: async () => {},
    getTcpPort: () => ({fetch: async req => {
      if (typeof req === "string") {
        if (!checks++) throw Error("starting");
        return new Response(null,{status:204});
      }
      calls++;
      return new Response(null,{status:403});
    }}),
  };
  const response = await transportFetch({container:box,waitUntil(){}}, new Request(base+"codex/responses",{headers,method:"POST"}));
  assert.equal(response.status,403);
  assert.equal(calls,1);
});

test("the container pins TLS destination, drops cookies and streams without following redirects", async () => {
  let handle, options;
  const http = {createServer(fn) { handle=fn; return {listen(){}}; }};
  const https = {request(opts, callback) {
    options=opts;
    const upstream = new PassThrough();
    upstream.setTimeout=()=>{};
    const reply = Object.assign(new PassThrough(),{statusCode:307,headers:{"set-cookie":"private",location:"https://example.org","content-type":"text/plain"}});
    callback(reply);
    reply.end("hello");
    return upstream;
  }};
  runInNewContext(server,{require: name => name==="node:http" ? http : https});
  const req = Object.assign(new PassThrough(), {method:"GET",url:"/backend-api/codex/models",headers:{...headers,host:"example.org",cookie:"private"}});
  const res = new PassThrough();
  res.writeHead=(status,h)=>{assert.equal(status,307);assert.deepEqual(Object.keys(h),["content-type"]);return res;};
  handle(req,res);
  req.end();
  assert.equal(options.hostname,"chatgpt.com");
  assert.equal(options.headers.cookie,undefined);
  assert.equal(options.headers.host,undefined);
  let body="";
  for await (const chunk of res) body+=chunk;
  assert.equal(body,"hello");
});

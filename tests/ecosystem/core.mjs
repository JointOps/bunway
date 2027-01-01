// Core behaviours on one framework: bun core.mjs <express|bunway|bunway-express-mode>. Prints one JSON object.
import {createRequire} from "module";const require=createRequire(import.meta.url);const fw=process.argv[2];
let mk,Router,J,U,St;if(fw!=="express"){const b=await import("../../src/index.ts");mk=fw==="bunway"?b.default:()=>b.default().enable("express mode");Router=b.Router;J=b.json;U=b.urlencoded;St=b.serveStatic}else{const e=require("express");mk=e;Router=e.Router;J=e.json;U=e.urlencoded;St=e.static}
const out={};async function T(n,setup,run){try{const a=mk();setup(a);const s=a.listen(0,()=>{});await Bun.sleep(5);const u="http://127.0.0.1:"+(s.port??s.address().port);out[n]=await Promise.race([run(u),Bun.sleep(1500).then(()=>"HANG")]);}catch(e){out[n]="THROW "+e.message.slice(0,70)}}
const g=async(u,o)=>{const r=await fetch(u,{redirect:"manual",...o});return r.status+" "+(r.headers.get("content-type")||"-")+" "+(await r.text()).slice(0,70)};const h=(u,k,o)=>fetch(u,{redirect:"manual",...o}).then(r=>r.status+" "+r.headers.get(k));
const post=(b,t="application/json")=>({method:"POST",headers:{"content-type":t},body:b});
await T("HEAD on GET route",a=>a.get("/",(q,s)=>s.send("abc")),u=>h(u,"content-length",{method:"HEAD"}));
await T("OPTIONS auto Allow",a=>{a.get("/",(q,s)=>s.send(""));a.post("/",(q,s)=>s.send(""))},u=>h(u,"allow",{method:"OPTIONS"}));
await T("wrong method on known path",a=>a.get("/",(q,s)=>s.send("")),async u=>(await fetch(u,{method:"POST"})).status);
await T("case-insensitive route",a=>a.get("/Foo",(q,s)=>s.send("ok")),async u=>(await fetch(u+"/foo")).status);
await T("trailing slash",a=>a.get("/foo",(q,s)=>s.send("ok")),async u=>(await fetch(u+"/foo/")).status);
await T("encoded param",a=>a.get("/:n",(q,s)=>s.json(q.params.n)),u=>g(u+"/a%2Fb%20c"));
await T("bad encoded param",a=>a.get("/:n",(q,s)=>s.json(q.params.n)),async u=>(await fetch(u+"/%zz")).status);
await T("req.url in mounted mw",a=>a.use("/api",(q,s)=>s.json([q.url,q.originalUrl,q.baseUrl,q.path])),u=>g(u+"/api/x?y=1"));
await T("req.url in handler",a=>a.get("/x",(q,s)=>s.json(q.url)),u=>g(u+"/x?y=1"));
await T("route order, same path",a=>{a.get("/a/:id",(q,s)=>s.send("param"));a.get("/a/me",(q,s)=>s.send("static"))},u=>g(u+"/a/me"));
await T("mw after route order",a=>{a.get("/",(q,s,n)=>{q.x=1;n()});a.use((q,s,n)=>{q.y=1;n()});a.get("/",(q,s)=>s.json([q.x,q.y]))},u=>g(u));
await T("two routers same prefix",a=>{const r=Router(),t=Router();r.get("/a",(q,s)=>s.send("a"));t.get("/b",(q,s)=>s.send("b"));a.use("/r",r);a.use("/r",t)},async u=>[await g(u+"/r/a"),await g(u+"/r/b")].join("|"));
await T("router falls through to app route",a=>{const r=Router();r.get("/a",(q,s)=>s.send("a"));a.use("/r",r);a.get("/r/b",(q,s)=>s.send("app"))},u=>g(u+"/r/b"));
await T("use(path array)",a=>a.use(["/a","/b"],(q,s)=>s.send("hit")),u=>g(u+"/b"));
await T("handler array",a=>a.get("/",[(q,s,n)=>n(),(q,s)=>s.send("ok")]),u=>g(u));
await T("route path array",a=>a.get(["/a","/b"],(q,s)=>s.send("ok")),u=>g(u+"/b"));
await T("router error mw",a=>{const r=Router();r.get("/",()=>{throw Error("x")});r.use((e,q,s,n)=>s.status(499).send("r"));a.use("/r",r)},u=>g(u+"/r"));
await T("default error prod",a=>a.get("/",()=>{throw Error("secret db")}),u=>g(u).then(x=>x.replace(/\s+/g," ")));
await T("err.status honoured",a=>a.get("/",()=>{const e=Error("no");e.status=403;throw e}),async u=>(await fetch(u)).status);
await T("bad json",a=>{a.use(J());a.post("/",(q,s)=>s.send("ok"))},async u=>(await fetch(u,post("{"))).status);
await T("json default limit 100kb",a=>{a.use(J());a.post("/",(q,s)=>s.send("ok"))},async u=>(await fetch(u,post(JSON.stringify("x".repeat(200000)).replace(/^/,"[")+"]"))).status);
await T("urlencoded extended nested",a=>{a.use(U({extended:true}));a.post("/",(q,s)=>s.json(q.body))},u=>g(u,post("a[b]=1&c[]=2&c[]=3","application/x-www-form-urlencoded")));
await T("body w/o parser",a=>a.post("/",(q,s)=>s.json({t:typeof q.body})),u=>g(u,post("{}")));
await T("send(object)",a=>a.get("/",(q,s)=>s.send({a:1})),u=>g(u));
await T("send(Buffer)",a=>a.get("/",(q,s)=>s.send(Buffer.from("x"))),u=>g(u));
await T("send(null)",a=>a.get("/",(q,s)=>s.send(null)),u=>g(u));
await T("sendStatus",a=>a.get("/",(q,s)=>s.sendStatus(404)),u=>g(u));
await T("res.write + end",a=>a.get("/",(q,s)=>{s.write("a");s.write("b");s.end("c")}),u=>g(u));
await T("delayed write stream",a=>a.get("/",(q,s)=>{s.write("a");setTimeout(()=>s.end("b"),30)}),u=>g(u));
await T("redirect",a=>a.get("/",(q,s)=>s.redirect("/x")),u=>h(u,"location"));
await T("double send",a=>a.get("/",(q,s)=>{s.send("a");try{s.send("b")}catch{}}),u=>g(u));
await T("clearCookie",a=>a.get("/",(q,s)=>s.clearCookie("a").send("")),u=>h(u,"set-cookie"));
await T("304 fresh etag",a=>a.get("/",(q,s)=>s.send("abc")),async u=>{const e=(await fetch(u)).headers.get("etag");return (await fetch(u,{headers:{"if-none-match":e}})).status});
await T("static index+range",a=>a.use(St(import.meta.dirname+"/node_modules/cors")),u=>h(u+"/package.json","content-range",{headers:{range:"bytes=0-3"}}));
await T("static dir redirect",a=>a.use(St(import.meta.dirname+"/node_modules/cors")),u=>h(u+"/lib","location"));
await T("static POST falls through",a=>{a.use(St(import.meta.dirname+"/node_modules/cors"));a.post("/package.json",(q,s)=>s.send("post"))},u=>g(u+"/package.json",{method:"POST"}));
await T("client abort event",a=>{globalThis.ab=0;a.get("/",(q,s)=>{(s.on??q.on)?.call(s.on?s:q,"close",()=>ab++)})},async u=>{const c=new AbortController();setTimeout(()=>c.abort(),50);await fetch(u,{signal:c.signal}).catch(()=>{});await Bun.sleep(100);return ab});
await T("req.hostname/subdomains",a=>a.get("/",(q,s)=>s.json([q.hostname,q.subdomains,q.xhr,q.get("X-A")])),u=>g(u,{headers:{host:"a.b.example.com","x-a":"1"}}));
await T("x-powered-by",a=>a.get("/",(q,s)=>s.send("")),async u=>(await fetch(u)).headers.has("x-powered-by")?"names the framework":"-");
await T("port in use",a=>{const p=a.listen(0);const n=p.port??p.address().port;const b=mk();globalThis.pe="none";try{const s=b.listen(n,()=>{});s?.on?.("error",e=>pe="event "+e.code)}catch(e){pe="throw "+e.code}a.get("/",(q,s)=>s.send(""))},async()=>{await Bun.sleep(50);return pe});
process.on("uncaughtException",()=>{});console.log(JSON.stringify(out));process.exit()

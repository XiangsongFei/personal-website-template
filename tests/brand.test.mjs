import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import worker from "../dist/server/index.js";

const get = (path, host="example-cv.com", method="GET") => worker.fetch(
  new Request("https://"+host+path,{method,headers:{accept:"text/html"}}),
  {ASSETS:{fetch:async()=>new Response(null,{status:404})}},
  {waitUntil(){},passThroughOnException(){}}
);
for(const [path,section] of [["/","home"],["/templates","templates"],["/templates/classic","classic"]]){
  test("Brand route "+path,async()=>{
    const response=await get(path+"?lang=en");
    assert.equal(response.status,200);
    const html=await response.text();
    assert.ok(html.includes('data-page="'+section+'"'));
    assert.ok(!html.includes("Preview hub"));
    for(const [,file] of html.matchAll(/(?:href|src)="(\/brand03\/[^"]+)"/g)){
      assert.ok((await readFile("dist/client"+file)).length);
    }
    assert.equal(await (await get(path,undefined,"HEAD")).text(),"");
  });
}
test("Classic and other hosts retain their own entry",async()=>{
  const sample=await get("/demo");
  assert.equal(sample.status,200);
  assert.match(await sample.text(),/Demo User/);
  assert.doesNotMatch(await (await get("/","sample.sites.example-cv.com")).text(),/brand03/);
  assert.equal((await get("/demo","sample.sites.example-cv.com")).status,404);
});

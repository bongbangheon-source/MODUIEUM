import assert from "node:assert/strict";
import {test} from "node:test";
import {readBoundedJson,RequestBodyTooLarge} from "../app/request-body.ts";
const url="http://localhost/api/test";
test("checks declared length and actual streamed UTF-8 size",async()=>{
  const encoder=new TextEncoder();
  const body=new ReadableStream({start(controller){
    controller.enqueue(encoder.encode('{"a":"'));
    controller.enqueue(encoder.encode('계단"}'));
    controller.close();
  }});
  await assert.rejects(readBoundedJson(new Request(url,{method:"POST",body,duplex:"half"}),10),RequestBodyTooLarge);
  await assert.rejects(readBoundedJson(new Request(url,{method:"POST",body:"{}",headers:{"content-length":"999"}}),10),RequestBodyTooLarge);
  assert.deepEqual(await readBoundedJson(new Request(url,{method:"POST",body:'{"a":"계단"}'}),64),{a:"계단"});
});
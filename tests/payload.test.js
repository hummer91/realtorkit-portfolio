// 보호: 압축 폭탄의 해제 도중 중단·위조 길이·서버/브라우저 동등 거부는 원문 파서 테스트가 못 잡는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync,deflateSync,deflateRawSync,brotliCompressSync} from 'node:zlib';
import {randomBytes} from 'node:crypto';
const shared=await import('../shared/payload.js').catch(e=>{if(e.code!=='ERR_MODULE_NOT_FOUND')throw e;return {}});
const node=await import('../server/parse/payload.js').catch(e=>{if(e.code!=='ERR_MODULE_NOT_FOUND')throw e;return {}});
const envelope=(value,compress=gzipSync)=>{const b=typeof value==='string'?Buffer.from(value):Buffer.from(JSON.stringify(value));return {encoding:'gzip-base64',decoded_bytes:b.length,data:compress(b).toString('base64')}};
const page={isSuccess:true,result:{totalCount:0,hasNextPage:false,list:[]},description:'한글·남향 🏡'};

test('poorly compressible multi-megabyte pages validate without a regexp stack overflow',async()=>{
 const value=randomBytes(4*1024*1024).toString('base64'),encoded=envelope(JSON.stringify(value));
 for(const decode of [shared.decodePage,node.decodeGzipPage])assert.equal(await decode(encoded),value);
});

test('shared native gzip and Node stream decoders round trip UTF-8 and enforce the envelope',async()=>{
 assert.equal(typeof shared.encodePage,'function');assert.equal(typeof node.decodeGzipPage,'function');
 const encoded=await shared.encodePage(page);
 assert.deepEqual(Object.keys(encoded).sort(),['data','decoded_bytes','encoding']);
 assert.equal(encoded.decoded_bytes,Buffer.byteLength(JSON.stringify(page)));
 assert.deepEqual(await shared.decodePage(encoded),page);
 assert.deepEqual(await node.decodeGzipPage(encoded),page);
});

test('both decoders reject malformed base64, unsafe declarations, non-gzip, truncation, CRC, trailing data and bad UTF-8',async()=>{
 assert.equal(typeof shared.decodePage,'function');assert.equal(typeof node.decodeGzipPage,'function');
 const good=envelope(page),bytes=Buffer.from(good.data,'base64');
 const crc=Buffer.from(bytes);crc[crc.length-8]^=1;
 const cases=[null,[],{...good,extra:1},{...good,encoding:'deflate-base64'},
  ...[-1,1.5,Number.MAX_SAFE_INTEGER+1,'1',null].map(decoded_bytes=>({...good,decoded_bytes})),
  {...good,decoded_bytes:good.decoded_bytes-1},{...good,decoded_bytes:good.decoded_bytes+1},
  ...['','###=',good.data+'\n','AA=A','AB==','AAB='].map(data=>({...good,data})),
  envelope(page,deflateSync),envelope(page,deflateRawSync),envelope(page,brotliCompressSync),
  {...good,data:bytes.subarray(0,-1).toString('base64')},{...good,data:crc.toString('base64')},
  {...good,data:Buffer.concat([bytes,Buffer.from([0])]).toString('base64')},
  {...good,data:Buffer.concat([gzipSync(''),bytes]).toString('base64')},
  {encoding:'gzip-base64',decoded_bytes:3,data:gzipSync(Buffer.from([0x22,0xff,0x22])).toString('base64')},
  envelope('not json')];
 for(const [i,bad] of cases.entries())for(const decode of [shared.decodePage,node.decodeGzipPage])
  await assert.rejects(async()=>decode(bad),e=>e.status===400,`case ${i}`);
});

test('bounded reader closes a bomb after the first over-budget chunk instead of draining it',async()=>{
 assert.equal(typeof shared.readBoundedBytes,'function');
 let produced=0,closed=false;
 async function* bomb(){try{for(let i=0;i<1000;i++){produced++;yield new Uint8Array(1024)}}finally{closed=true}}
 await assert.rejects(shared.readBoundedBytes(bomb(),2048),e=>e.status===413);
 assert.equal(produced,3);assert.equal(closed,true);
});

test('single-page 8MiB minus/exact/plus and forged small decoded_bytes use actual streaming bytes',async()=>{
 assert.equal(typeof node.decodeGzipPage,'function');
 for(const delta of [-1,0,1]){
  const value='x'.repeat(8*1024*1024+delta-2),encoded=envelope(value);
  // envelope(string) treats input as serialized JSON.
  encoded.data=gzipSync(JSON.stringify(value)).toString('base64');encoded.decoded_bytes=Buffer.byteLength(JSON.stringify(value));
  for(const decode of [shared.decodePage,node.decodeGzipPage]){
   if(delta<=0)assert.equal((await decode(encoded)).length,value.length);
   else await assert.rejects(decode(encoded),e=>e.status===413);
  }
 }
 const bomb=envelope(JSON.stringify('x'.repeat(12*1024*1024)));bomb.decoded_bytes=1;
 for(const decode of [shared.decodePage,node.decodeGzipPage])await assert.rejects(decode(bomb),e=>e.status===413);
 const small=envelope(page);small.decoded_bytes=1;
 for(const decode of [shared.decodePage,node.decodeGzipPage])await assert.rejects(decode(small),e=>e.status===400);
});

test('remaining logical budget, including UTF-8, is enforced during each decoder stream',async()=>{
 assert.equal(typeof node.decodeGzipPage,'function');
 const encoded=envelope(page);
 for(const decode of [shared.decodePage,node.decodeGzipPage]){
  assert.deepEqual(await decode(encoded,{maxBytes:encoded.decoded_bytes}),page);
  await assert.rejects(decode(encoded,{maxBytes:encoded.decoded_bytes-1}),e=>e.status===413);
 }
});

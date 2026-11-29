export class RequestBodyTooLarge extends Error {}

export async function readBoundedJson(request:Request,maxBytes:number):Promise<unknown> {
  const declared=request.headers.get("content-length");
  if(declared!==null&&Number(declared)>maxBytes)throw new RequestBodyTooLarge();
  if(!request.body)throw new SyntaxError("Missing JSON body");
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,raw="";
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes){
        void reader.cancel().catch(()=>{});
        throw new RequestBodyTooLarge();
      }
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode());
  }finally{reader.releaseLock();}
}
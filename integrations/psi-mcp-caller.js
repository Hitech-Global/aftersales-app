'use strict';
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
// Config is supplied by the trusted backend, never a browser request.
function createPsiMcpCaller({endpoint,token,allowLoopback=false,timeoutMs=5000}={}){
 const url=new URL(endpoint);
 const loopback=url.protocol==='http:'&&url.hostname==='127.0.0.1'&&allowLoopback===true;
 if((url.protocol!=='https:'&&!loopback)||url.username||url.password||url.search||url.hash||
    typeof token!=='string'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token)||
    !Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>15000)throw new Error('PSI_MCP_INVALID_CONFIG');
 return async function callTool(request){
  const client=new Client({name:'aftersales-cost-reader',version:'1.0.0'});
  const transport=new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:'Bearer '+token},redirect:'error'}});
  try{
   await client.connect(transport,{timeout:timeoutMs});
   return await client.callTool(request,undefined,{timeout:timeoutMs});
  }finally{try{await client.close()}catch(_){}}
 };
}
module.exports={createPsiMcpCaller};

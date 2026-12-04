import type { ToolId } from '../config/optionalTools'
export interface ToolRequest {id:ToolId; page?:string; finish:(proceed:boolean)=>void}
export async function withOptionalTool<T>(run:()=>Promise<T>):Promise<T>{
  const page = () => document.querySelector('[data-active-page]')?.getAttribute('data-active-page')
  const originalPage=page()
  try{return await run()}catch(error){
    const match=/OPTIONAL_REQUIRED:(pdf|ocr)(?::(\d+))?/.exec(String(error))
    if(!match || !originalPage || originalPage!==page())throw error
    const proceed=await new Promise<boolean>(resolve=>window.dispatchEvent(new CustomEvent<ToolRequest>('optional:prompt',{
      detail:{id:match[1] as ToolId,page:match[2],finish:resolve}
    })))
    if(!proceed || originalPage!==page())throw Error('작업을 중단했습니다. 준비되면 파일을 다시 선택해 주세요.')
    return run()
  }
}

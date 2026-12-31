const sc = id => document.getElementById(id);
const feed=sc('feed'), still=sc('still');
let session=0;
const reportScan = text => sc('scanStatus').textContent=text;
function endShare(){
    feed.srcObject?.getTracks().forEach(t=>{t.onended=null;t.stop()});
    feed.srcObject=null;
}
function stopScan(){
    session++;
    detachLive();
    still.width=0;
    sc('scanPanel').hidden=still.hidden=true;
    sc('sc-result').replaceChildren();
    reportScan('');
}
sc('scanClose').onclick=stopScan;
window.addEventListener('pagehide',stopScan);
let live=null;
function liveControls(on){
    sc('scanStart').textContent=on?'스캔 종료':'스캔 시작';
    sc('scanStart').classList.toggle('recording',on);
    sc('gameFile').disabled=on;
    sc('scanClose').hidden=on;
    sc('scanCount').hidden=!on;
}
function detachLive(){
    const state=live;
    live=null;
    if(state){
        state.clock?.terminate();
        clearInterval(state.timer);
        liveControls(false);
    }
    endShare();
}
function finishLive(reason='스캔 종료'){
    if(!live)return;
    const state=live;
    detachLive();
    session++;
    still.width=0;still.hidden=true;
    const matches=[];
    for(const key of state.keys){
        const options=[...state.found.values()].filter(item=>item.key===key);
        const readable=options.filter(item=>item.raw);
        for(const item of (readable.length?readable:options)){
            item.review=item.hits<2;
            matches.push(item);
        }
    }
    if(!matches.length){
        reportScan(reason+' · 인식한 장비가 없습니다. 전체 화면의 장비 목록을 천천히 스크롤해 주세요.');
        return;
    }
    displayMatches(matches,matches.length);
    reportScan(reason+' · 장비 '+state.keys.size+'종 누적 · '+state.pages+'프레임 인식. K는 1,000배로 환산한 추정값입니다. 모든 항목이 기본 선택됩니다. 중복은 하나만 남기고 빈 수량은 입력하거나 체크를 해제하세요.');
    sc('sc-result').querySelector('button').textContent='체크한 장비 한 번에 반영';
}
function similarFrame(a,b){
    if(!a||!b)return false;
    let diff=0,changed=0;
    for(let i=0;i<a.length;i+=4){
        const d=Math.abs(a[i+1]-b[i+1]);
        diff+=d;
        if(d>20)changed++;
    }
    return changed<32 && diff<9000;
}
// 1920×1080 기준 목록을 오른쪽 정렬, 중앙 16:9, 가로 확장 순으로 검사한다.
function listRegions(w,h){
    if(!w||!h)return [];
    const sx=w/1920, sy=h/1080;
    const region=(x,scale)=>[x,225*sy,810*scale,810*sy];
    if(Math.abs(w/h-16/9)<=.015)return [region(1036*sx,sx)];
    if(w/h<16/9||w/h>2.5)return [];
    return [region(w-884*sy,sy),region(w/2+76*sy,sy),region(1036*sx,sx)];
}
function scanRegions(source,canvas,regions,bank,state){
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    let best=null, bestScore=-1, selected=0;
    const order=regions.map((_,i)=>i);
    if(state?.preferred>0 && state.preferred<order.length)
        order.unshift(...order.splice(state.preferred,1));
    for(const i of order){
        ctx.drawImage(source,...regions[i],0,0,810,810);
        const rows=cardRows(ctx);
        if(state && (rows.length<3||rows.some((y,j)=>j&&Math.abs(y-rows[j-1]-147.5)>4)))continue;
        const page=recognizeCards(canvas,bank,rows,!!state);
        // 서로 다른 영역에서 읽은 결과를 합치면 잘린 카드가 중복될 수 있다.
        const score=page.items.reduce((n,item)=>n+(item.raw?3:1),0);
        if(score>bestScore){best=page;bestScore=score;selected=i}
        if(state && score>=9)break;
    }
    if(state)state.preferred=bestScore>0?selected:0;
    else if(regions.length>1)ctx.drawImage(source,...regions[selected],0,0,810,810);
    return best||{items:[],slots:0};
}
function sampleLive(state){
    if(live!==state||!state.bank)return;
    const track=state.track;
    if(track.readyState!=='live'||track.getSettings().displaySurface!=='monitor'){
        finishLive('공유 종료');return;
    }
    if(track.muted||feed.readyState<2){state.prev=null;return}
    const w=feed.videoWidth,h=feed.videoHeight;
    if(!w||!h)return;
    const regions=listRegions(w,h);
    if(!regions.length){finishLive('16:9 또는 21:9 전체 화면을 선택하세요');return}
    const probe=state.probe;
    const left=Math.min(...regions.map(r=>r[0]));
    const right=Math.max(...regions.map(r=>r[0]+r[2]));
    probe.drawImage(feed,left,regions[0][1],right-left,regions[0][3],0,0,135,135);
    const now=performance.now(),pixels=probe.getImageData(0,0,135,135).data;
    // 정지 대기 없이 움직이는 프레임도 분석한다. 같은 영상 프레임의 중복 투표는 막는다.
    const frame=feed.getVideoPlaybackQuality?.().totalVideoFrames || feed.currentTime;
    if(state.frame===frame)return;
    state.frame=frame;
    if(similarFrame(pixels,state.last)){
        if(state.repeat)return;
        state.repeat=true;
    }else state.repeat=false;
    state.last=pixels;
    const {items}=scanRegions(feed,state.canvas,regions,state.bank,state);
    if(!items.length)return;
    state.pages++;
    const voted=new Set();
    for(const item of items){
        const id=item.key+':'+item.raw;
        if(voted.has(id))continue;
        voted.add(id);
        const prior=state.found.get(id);
        if(prior){prior.hits++;continue}
        item.hits=1;
        item.thumb=item.tile.toDataURL();
        delete item.tile;
        state.found.set(id,item);
        state.keys.add(item.key);
    }
    sc('scanCount').textContent='● 공유 중 · 장비 '+state.keys.size+'종 누적';
    reportScan(state.pages+'프레임 인식 · 이번 화면 '+items.length+'개 · 멈추지 않고 천천히 내리세요. 종료 후 확인한 수량만 저장합니다.');
}
async function startLive(){
    stopScan();
    const id=session;
    if(!navigator.mediaDevices?.getDisplayMedia)return showToast('PC에서 HTTPS 또는 localhost로 접속하세요.','warning');
    try{
        const stream=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'monitor',frameRate:{ideal:20}},audio:false});
        const track=stream.getVideoTracks()[0];
        if(id!==session||track?.getSettings().displaySurface!=='monitor'){
            stream.getTracks().forEach(t=>t.stop());
            if(id===session)showToast('창이나 탭 대신 전체 화면을 선택하세요.','warning');
            return;
        }
        feed.srcObject=stream;
        const canvas=document.createElement('canvas'),probe=document.createElement('canvas');
        canvas.width=canvas.height=810;probe.width=probe.height=135;
        const state=live={track,canvas,probe:probe.getContext('2d',{willReadFrequently:true}),found:new Map(),keys:new Set(),pages:0};
        track.onended=()=>{if(state===live)finishLive('공유 종료')};
        liveControls(true);sc('scanPanel').hidden=false;
        sc('scanCount').textContent='● 공유 중 · 장비 0종 누적';
        reportScan('게임 장비 화면으로 전환한 뒤 천천히 끝까지 스크롤하세요.');
        const [,bank]=await Promise.all([feed.play(),loadIconBank()]);
        if(state!==live)return;
        state.bank=bank;
        const tick=()=>{try{sampleLive(state)}catch{if(state===live)finishLive('화면을 읽지 못해 중지했습니다')}};
        // 게임 전환 후 비활성 탭에서도 캡처를 계속한다.
        try{
            state.clock=new Worker('scan-clock.js');
            state.clock.onmessage=tick;
            state.clock.onerror=()=>{state.clock.terminate();if(state===live)state.timer=setInterval(tick,100)};
        }catch{state.timer=setInterval(tick,100)}
        tick();
    }catch(e){if(id===session){stopScan();showToast('화면 공유가 취소되었거나 장비 아이콘을 읽지 못했습니다.','warning')}}
}
sc('scanStart').onclick=()=>live?finishLive():startLive();
function scApply(){
    if(live)return;
    const changes=new Map();
    let estimates=0;
    for(const select of document.querySelectorAll('#sc-result [data-sc-idx]:checked')){
        if(!select.value)continue;
        const input=select.closest('tr').querySelector('[data-sc-qty]');
        const qty=input.valueAsNumber;
        if(input.dataset.estimated==='true' && qty===Number(input.defaultValue))estimates++;
        if(!Number.isSafeInteger(qty)||qty<0||changes.has(select.value))return reportScan('수량이 비었거나 잘못됐습니다. 장비 중복도 확인하세요.');
        changes.set(select.value,qty);
    }
    if(!changes.size)return reportScan('반영할 장비를 선택하세요.');
    const inv=JSON.parse(localStorage.getItem('ba_inv_data')||'{}');
    const lines=Array.from(changes,([key,n])=>document.getElementById(key).closest('.item-input').title+'  '+(inv[key]??0)+' → '+n);
    const preview=lines.slice(0,6).join('\n')+(lines.length>6?'\n외 '+(lines.length-6)+'종':'');
    const warning=estimates?'K 환산값 '+estimates+'건이 포함되어 기존 수량의 끝자리가 달라질 수 있습니다.\n':'';
    if(!confirm(warning+'선택한 장비 '+changes.size+'종의 보유량을 한 번에 변경할까요?\n'+preview))return;
    for(const [k,n] of changes)inv[k]=n;
    localStorage.setItem('ba_inv_data',JSON.stringify(inv));
    for(const [k,n] of changes)document.getElementById(k).value=n;
    sc('sc-result').replaceChildren();runAnalysis();reportScan(changes.size+'개 반영 완료 · 다음 목록은 스캔 시작을 누르세요.');
}
function readNumber(ctx,x,y){
    const pixels=ctx.getImageData(x-112,y-3,118,28).data;
    const ink=new Float32Array(pixels.length/4);
    for(let i=0;i<ink.length;i++){
        const p=i*4;
        ink[i]=Math.max(0,Math.min(1,1.3-Math.hypot(pixels[p]-49,pixels[p+1]-69,pixels[p+2]-92)/125));
    }
    let result='';
    for(let j=0;j<6;j++){
        const right=112-Math.round(17.25*j)-(result.endsWith('K')?2:0);
        const scores=[];
        for(const [ch,shape] of Object.entries(digitShapes)){
            if((!j&&ch==='x')||(j&&ch==='K'))continue;
            let best=Infinity;
            for(let dy=1;dy<=5;dy++)for(let dx=-3;dx<=3;dx++){
                let error=0;
                for(let k=0;k<396;k++){
                    const delta=ink[(dy+Math.floor(k/18))*118+right-18+dx+k%18]-shape[k]/9;
                    error+=delta*delta;
                }
                best=Math.min(error/396,best);
            }
            scores.push([best,ch]);
        }
        scores.sort((a,b)=>a[0]-b[0]);
        const [err,ch]=scores[0];
        if(err>(ch === 'x' && result.length>=2 ? .28 : .14)||scores[1][0]-err<.009)return '';
        if(ch==='x')return /^\d+K?$/.test(result)?result:'';
        result=ch+result;
    }
    return '';
}
async function readGame(source,width,height,batch=false){
    const regions=listRegions(width,height);
    if(!regions.length){
        endShare();sc('scanPanel').hidden=false;reportScan('16:9 또는 21:9 전체 화면을 사용하세요.');return;
    }
    still.width=810;still.height=810;
    endShare();
    sc('scanPanel').hidden=still.hidden=false;
    const id=session;
    reportScan('장비 아이콘 비교 중…');
    let bank;
    try{bank=await loadIconBank()}catch{
        if(id===session)reportScan('아이콘을 불러오지 못했습니다. 다시 시도하세요.');
        return;
    }
    if(id!==session)return;
    const page=scanRegions(source,still,regions,bank);
    if(batch)return page;
    displayMatches(page.items,page.slots);
}
function recognizeCards(surface,bank,rows,liveMode=false){
    const ctx=surface.getContext('2d',{willReadFrequently:true}),items=[];
    for(const y of rows)for(let c=0;c<5;c++){
        const x=159*c;
        const raw=readNumber(ctx,x+146,y+112);
        const tile=document.createElement('canvas');
        tile.width=169;tile.height=147;
        tile.getContext('2d').drawImage(surface,x,y,169,147,0,0,169,147);
        const tier=tierOf(ctx,x,y);if(!raw && !tier)continue;
        const key=knownMatch(tile,tier)||matchIcon(tile,bank,tier);
        if(!key)continue;
        const estimated=raw.endsWith('K');
        const qty=estimated?String(Number(raw.slice(0,-1))*1000):raw;
        items.push({...(liveMode?{tile}:{thumb:tile.toDataURL()}),key,raw,qty,estimated});
    }
    return {items,slots:rows.length*5};
}
function displayMatches(matches,slots){
    const items=Array.from(new Map(matches.map(item=>[item.key+':'+item.raw,item])).values());
    for(const item of items)item.duplicate=items.filter(other=>other.key===item.key).length>1;
    scRenderResults(items);
    document.querySelectorAll('[data-scan-name]').forEach((span,i)=>{
        const item=items[i];
        const [category,tier]=item.key.split('_T');
        const name=document.getElementById(item.key).closest('.item-input').title;
        span.textContent=(tier==='0'?'만능':'T'+tier)+' '+CATEGORIES[category]+' · '+name+(item.duplicate?' (중복 확인)':item.review?' (1회 인식)':'');
        if(item.estimated)span.textContent+=' ('+item.raw+' 환산 · 추정값)';
    });
    document.querySelectorAll('[data-sc-qty]').forEach((input,i)=>{
        if(!items[i].qty||items[i].estimated){
            input.placeholder='미인식';
            input.style.borderColor='#dd8614';
        }
    });
    const exact=items.filter(i=>i.qty&&!i.estimated).length;
    reportScan('장비 '+items.length+'개 일치 · '+(matches.length-items.length)+'건 중복 통합 · '+(slots-matches.length)+'칸 제외 · 숫자 '+exact+'칸 · 축약 '+items.filter(i=>i.raw.endsWith('K')).length+'칸 · 미인식 '+items.filter(i=>!i.raw).length+'칸. K는 1,000배로 환산한 추정값입니다. 모든 항목이 기본 선택됩니다. 수량을 확인하세요.');
}
sc('gameFile').onchange=async e=>{
    const files=Array.from(e.target.files);
    if(!files.length)return;
    e.target.value='';stopScan();
    const id=session,all=[];
    let slots=0,failed=0;
    for(const file of files){
        let image;
        try{
            image=await createImageBitmap(file);
            if(id!==session)return;
            const page=await readGame(image,image.width,image.height,true);
            if(id!==session)return;
            if(!page){failed++;continue}
            all.push(...page.items);slots+=page.slots;
        }catch{failed++}finally{image?.close()}
    }
    if(id!==session)return;
    sc('scanPanel').hidden=false;
    if(!all.length && failed===files.length)return reportScan('이미지를 확인하세요. 16:9 또는 21:9 전체 화면이 필요합니다.');
    displayMatches(all,slots);
    if(failed)sc('scanStatus').prepend('열지 못한 화면 '+failed+'장 · ');
};

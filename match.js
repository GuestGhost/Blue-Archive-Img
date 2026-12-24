let iconBank;
function iconVector(source,size,template){
    const canvas=document.createElement('canvas');
    canvas.width=40; canvas.height=32;
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingQuality='high';
    ctx.fillStyle='#e7eff5';ctx.fillRect(0,0,40,32);
    if(template)ctx.drawImage(source,20-size/2,16-size*.395,size,size*.79);
    else ctx.drawImage(source,4,10,160,128,0,0,40,32);
    // 하단 수량과 티어, 양옆 카드 경계를 제외한다.
    const pixels=ctx.getImageData(4,2,32,23).data;
    const out=new Float32Array(32*23*3);
    let sum=0,energy=0;
    for(let i=0,j=0;i<pixels.length;i+=4){
        for(let k=0;k<3;k++)sum+=out[j++]=pixels[i+k];
    }
    const mean=sum/out.length;
    for(let i=0;i<out.length;i++){out[i]-=mean;energy+=out[i]*out[i]}
    if(energy/out.length<100)return null;
    const length=Math.sqrt(energy);
    for(let i=0;i<out.length;i++)out[i]/=length;
    return out;
}
function loadIconBank(){
    return iconBank??=Promise.all(FARMING_DATA.map(async ({category,tier})=>{
        const img=new Image();
        img.src=BASE_IMG+'/'+iconFor(category,tier);
        await img.decode();
        return {key:category+'_T'+tier,tier,templates:tier!==1?[cardVector(img,tier,true)]:[32,37,40,42,47].map(size=>iconVector(img,size,true)).filter(Boolean)};
    })).catch(err=>{iconBank=null;throw err});
}
function matchIcon(tile,bank,tier){
    const input=tier!==1?cardVector(tile,tier,false):iconVector(tile,0,false);
    if(!input)return '';
    let first=0,second=0,key='';
    for(const item of bank){
        if(item.tier!==tier)continue;
        let score=0;
        for(const v of item.templates){
            let dot=0;
            for(let i=0;i<v.length;i++)dot+=input[i]*v[i];
            score=Math.max(score,dot);
        }
        if(score>first){second=first;first=score;key=item.key}
        else second=Math.max(second,score);
    }
    // 비슷한 후보가 여러 개면 반영 후보에서 제외한다.

    return first>=.72 && first-second>=(first>.95 ? .025 : .12) ? key : '';
}

function cardRows(ctx){
    const p=ctx.getImageData(0,0,810,810).data, rows=[];
    for(let y=135;y<805;y++){
        let count=0;
        for(let c=0;c<5;c++){
            let hits=0;
            for(let x=30;x<132;x+=3){
                const pos=((y*810)+159*c+x)*4;
                if(p[pos]>239 && p[pos+4*810*3]<214)hits++;
            }
            if(hits>24)count++;
        }
        if(count && (!rows.length||y-139-rows.at(-1)>120))rows.push(y-139);
    }
    return rows;
}
function tierOf(ctx,x,y){
    const a=ctx.getImageData(x+10,y+107,54,30).data;
    const mask=new Uint8Array(54*30);
    for(let i=0;i<mask.length;i++)mask[i]=a[4*i+2]-a[4*i]>75&&a[4*i]<130;
    let best=175,tier=0;
    for(const [t,ref] of Object.entries(tierMasks)){
        for(let dy=0;dy<=6;dy++)for(let dx=0;dx<=6;dx++){
            let err=0;
            for(let j=0;j<24 && err<best;j++)for(let i=0;i<48;i++)
                err+=mask[(j+dy)*54+i+dx]!==ref.charCodeAt(j*48+i)-48;
            if(err<best){best=err;tier=Number(t)}
        }
    }
    return tier;
}
function cardVector(source,tier,template){
    const c=document.createElement('canvas');c.width=80;c.height=62;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    if(template && tier===0)ctx.drawImage(source,31,19,54,54,0,0,80,62);
    else if(!template && tier===0)ctx.drawImage(source,39,30,54,54,0,0,80,62);
    else if(template){
        const g=ctx.createLinearGradient(0,0,80,62);
        g.addColorStop(0,'#ffffff');g.addColorStop(.45,'#eff1f1');g.addColorStop(1,'#b8c6d9');
        ctx.fillStyle=g;ctx.fillRect(0,0,80,62);
        ctx.drawImage(source,0,0,80,62);
    }else ctx.drawImage(source,36,26,80,62,0,0,80,62);
    const a=ctx.getImageData(5,4,70,54).data;
    const v=[];
    for(let y=0;y<54;y+=3)for(let x=0;x<69;x+=3)for(let k=0;k<3;k++){
        let sum=0;
        for(let j=0;j<3;j++)for(let i=0;i<3;i++)sum+=a[4*((y+j)*70+x+i)+k];
        v.push(sum/9);
    }
    const avg=v.reduce((a,b)=>a+b)/v.length;
    const len=Math.sqrt(v.reduce((a,b)=>a+(b-avg)**2,0));
    return Float32Array.from(v,z=>(z-avg)/(len||1));
}

const knownCards=Object.entries(cardFeatures).map(([key,encoded])=>({
    key,tier:Number(key.split('_T')[1]),rgb:Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
}));
function knownMatch(tile,tier){
    const [left,top,step]=tier===1?[24,17,7]:[40,30,4];
    const w=16*step,h=14*step;
    const data=tile.getContext('2d').getImageData(left,top,w,h).data;
    const rgb=new Float32Array(16*14*3);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const n=(Math.floor(y/step)*16+Math.floor(x/step))*3;
        for(let k=0;k<3;k++)rgb[n+k]+=data[(y*w+x)*4+k]/(step*step);
    }
    let best=Infinity,next=Infinity,selected='';
    for(const ref of knownCards){
        if(ref.tier!==tier)continue;
        let error=0;
        for(let n=0;n<rgb.length;n++)error+=(rgb[n]-ref.rgb[n])**2;
        error=Math.sqrt(error/rgb.length);
        if(error<best){next=best;best=error;selected=ref.key}
        else next=Math.min(next,error);
    }
    return best<15 && best<next*.72 ? selected : '';
}

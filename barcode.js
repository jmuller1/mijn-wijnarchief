'use strict';
// The built-in detector is optional. This self-contained fallback decodes
// EAN-13, EAN-8 and UPC-A by sampling horizontal/vertical scanlines.
const WineBarcode=(()=>{
 const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
 const G=L.map(x=>[...x].reverse().map(c=>c==='0'?'1':'0').join(''));
 const R=L.map(x=>[...x].map(c=>c==='0'?'1':'0').join(''));
 const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
 function valid(s){return /^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(s)&&[...s].reverse().reduce((a,c,i)=>a+Number(c)*(i%2?3:1),0)%10===0}
 function normalize(s){s=String(s).trim();if(/^\d[\d\s]*$/.test(s))s=s.replace(/\s/g,'');return /^\d{12}$/.test(s)&&valid(s)?'0'+s:s}
 // Use the detected symbology, not just the number of digits: numeric QR,
 // Code 128 and UPC-E values must not be mistaken for EAN barcodes.
 function checkedDetection(result){
  if(typeof result?.rawValue!=='string')return null;
  const raw=result.rawValue.trim(),length={ean_13:13,ean_8:8,upc_a:12}[result.format];
  if(length&&(raw.length!==length||!valid(raw)))return null;
  return normalize(raw)||null
 }
 function modules(s){
  const n=s.length,k=n===95?6:4, middle=3+k*7;
  if((n!==95&&n!==67)||s.slice(0,3)!=='101'||s.slice(middle,middle+5)!=='01010'||s.slice(-3)!=='101')return null;
  let left='',right='',p='';
  for(let i=0;i<k;i++){let b=s.slice(3+i*7,10+i*7),l=L.indexOf(b),g=G.indexOf(b),r=R.indexOf(s.slice(middle+5+i*7,middle+12+i*7));if(r<0||l<0&&g<0)return null;if(n===67&&l<0)return null;left+=l>=0?l:g;p+=l>=0?'L':'G';right+=r}
  const leading=parity.indexOf(p);if(n===95&&leading<0)return null;
  const code=(n===95?leading:'')+left+right;return valid(code)?code:null
 }
 function row(gray){
  let lo=255,hi=0;for(const x of gray){lo=Math.min(lo,x);hi=Math.max(hi,x)}if(hi-lo<45)return null;
  for(const fraction of [.45,.55,.35,.65]){
   const threshold=lo+(hi-lo)*fraction;
   const bits=Array.from(gray,x=>x<threshold?1:0);
   for(const b of [bits,bits.slice().reverse()]){
    const runs=[];let start=0;for(let i=1;i<=b.length;i++)if(i===b.length||b[i]!==b[start]){runs.push({s:start,n:i-start,v:b[start]});start=i}
    // EAN-13 has 59 runs, EAN-8 43; digit patterns each have four runs.
    for(let i=0;i<runs.length;i++){if(runs[i].v!==1)continue;
     for(const [count,len] of [[59,95],[43,67]]){const end=runs[i+count-1];if(!end||end.v!==1)continue;const width=end.s+end.n-runs[i].s,unit=width/len;
      if(unit<1.1||runs[i].n/unit<.55||runs[i].n/unit>1.55||runs[i+1].n/unit<.55||runs[i+1].n/unit>1.55||runs[i+2].n/unit<.55||runs[i+2].n/unit>1.55)continue;
      if((runs[i-1]?.n??0)<unit*3||(runs[i+count]?.n??0)<unit*3)continue;
      let s='';for(let j=0;j<len;j++)s+=b[Math.floor(runs[i].s+(j+.5)*unit)];
      const code=modules(s);if(code)return code;
     }
    }
   }
  }return null
 }
 const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
 let native=null;async function scan(source){if('BarcodeDetector'in window){try{if(!native){const formats=(await BarcodeDetector.getSupportedFormats()).filter(x=>['ean_13','ean_8','upc_a','upc_e','code_128','code_39','itf','qr_code'].includes(x));if(formats.length)native=new BarcodeDetector({formats})}if(native){const found=await native.detect(source);for(const result of found){const code=checkedDetection(result);if(code)return code}}}catch{}}
  const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;if(!w||!h)return null;
  const scale=Math.min(1,1100/Math.max(w,h));canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);ctx.drawImage(source,0,0,canvas.width,canvas.height);const W=canvas.width,H=canvas.height,data=ctx.getImageData(0,0,W,H).data;
  for(const vertical of [false,true])for(const f of [.5,.42,.58,.34,.66,.25,.75,.16,.84]){const n=vertical?H:W, fixed=Math.min((vertical?W:H)-1,Math.floor((vertical?W:H)*f)), gray=new Uint8Array(n);for(let i=0;i<n;i++){const j=4*(vertical?i*W+fixed:fixed*W+i);gray[i]=(data[j]*3+data[j+1]*6+data[j+2])/10}const v=row(gray);if(v)return v}
  return null
 }
 return {scan,normalize,valid,modules,row}
})();

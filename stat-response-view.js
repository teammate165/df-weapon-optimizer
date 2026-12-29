import {statDefinition,statRowPlan} from './stat-definitions.js?v=aecfabf2bb690b70';
import {esc} from './ui/dom.js?v=aecfabf2bb690b70';
import {fmt as formatNumber} from './ui/format.js?v=aecfabf2bb690b70';
import {t} from './ui/i18n.js?v=aecfabf2bb690b70';
import {createDialog,dialogHeading,openDialog} from './ui/dialog.js?v=aecfabf2bb690b70';
import {svgEl as svg,niceStep} from './ui/svg.js?v=aecfabf2bb690b70';
const fmt=(v,d=3)=>formatNumber(v,d);
const signed=v=>(v>0?'+':'')+fmt(v);
const notes={stat:'Attachments and calibration stay fixed along this curve; only the selected stat varies.',
 tune:'Everything else stays fixed; only this calibration slider moves.',
 damage:'Full damage out to the effective range, then each falloff band of this build’s bullet.'};
// A calibration curve's series are stat paths: label them from the registry, and keep only rows the stats pane shows.
function labelTuneSeries(curve,context){
 const plan=statRowPlan(context.base,context.current);
 return curve.series.flatMap(s=>{
  const definition=statDefinition(s.key);
  if(!definition||!plan.visible(s.key))return [];
  return [{...s,label:plan.label(s.key),unit:definition.unit,better:definition.better>0?'higher':definition.better<0?'lower':'neutral'}];
 });
}
// One chart dialog for three curve kinds (tools/builder_stat_response.mjs): show({response_stat}) for a main stat,
// show({response_tune: {slot, id}, title}) for a calibration slider, show({response_damage: true}) for damage falloff.
export function createStatResponseView({load,getContext}){
 let dialog,serial=0,activeCurve=null;const cache=new Map();
 window.addEventListener('resize',()=>{if(dialog?.open&&activeCurve)requestAnimationFrame(()=>{if(dialog.open)draw(activeCurve,dialog.querySelector('#response-metric').value);});});
 function frame(context,title,body){
  dialog.innerHTML=dialogHeading(`<h2>${esc(title)}</h2><p class="curve-context">${esc(context.weapon_name)}, ${esc(context.mode_name)}</p>`,esc(t('Close')))+body;
 }
 return async function show(spec){
  const {title:requestedTitle,...query}=spec;
  const context=structuredClone(getContext()),r={weapon_id:context.weapon_id,mode:context.mode,config:context.config,tunes:context.tunes,shot_count:2,...query},key=JSON.stringify(r);
  if(!dialog){dialog=createDialog('stat-response-dialog');dialog.addEventListener('close',()=>serial++);}
  const ticket=++serial;activeCurve=null;frame(context,requestedTitle??t('Response'),`<p class="helper curve-loading" role="status">${esc(t('Calculating…'))}</p>`);openDialog(dialog);
  try{
   if(!cache.has(key)){cache.set(key,load(r).then(result=>result.response_curve).catch(error=>{cache.delete(key);throw error;}));if(cache.size>8)cache.delete(cache.keys().next().value);}
   const raw=await cache.get(key);if(ticket!==serial||!dialog.open)return;
   const series=raw.kind==='tune'?labelTuneSeries(raw,context):raw.series.filter(s=>!s.replaced);
   const title=requestedTitle??t(raw.title),curve={...raw,title,series:series.map(s=>({...s,label:t(s.label),unit:t(s.unit)})),absolute:series.map(s=>s.unit),x_label:raw.x_label?t(raw.x_label):requestedTitle,x_unit:t(raw.x_unit??''),current_label:t(raw.current_label)};
   if(!series.length){frame(context,title,`<p class="helper curve-loading" role="status">${esc(t('This slider moves no stat the Workshop shows.'))}</p>`);return;}
   activeCurve=curve;
   const current=curve.kind==='stat'?`<span>${esc(t('Counted now'))}: <strong>${fmt(curve.current_x)}</strong><br>${esc(t('Displayed'))}: ${fmt(curve.displayed_current)}</span>`:`<span>${esc(curve.current_label)}: <strong>${fmt(curve.current_x)} ${esc(curve.x_unit)}</strong></span>`;
   frame(context,title,`<p class="curve-note curve-note-top">${esc(t(notes[curve.kind]))}</p><div class="curve-controls"><label>${esc(t('Stat'))} <select id="response-metric">${series.map(s=>`<option value="${esc(s.key)}">${esc(s.label)} (${esc(s.unit)})</option>`).join('')}</select></label>${current}</div><svg class="response-chart" role="img" data-current-main="${curve.current_x}" aria-label="${esc(title)} for ${esc(context.weapon_name)}"></svg><div class="curve-investment"></div><p class="curve-marginal"></p>`);
   const select=dialog.querySelector('#response-metric');select.onchange=()=>draw(curve,select.value);draw(curve,series[0].key);
  }catch(error){if(ticket===serial&&dialog.open)frame(context,requestedTitle??t('Response'),`<p class="helper curve-loading" role="alert">${esc(t(error.message))}</p>`);}
 };
 function draw(curve,key){
  const metric=curve.series.find(s=>s.key===key),xs=curve.xs,ys=metric.values;
  const indexAt=x=>xs.reduce((best,v,i)=>Math.abs(v-x)<Math.abs(xs[best]-x)?i:best,0);
  const now=curve.current_x,points=curve.kind==='stat';
  const currentIndex=indexAt(now),current=ys[currentIndex],next5=ys[indexAt(now+5)],next10=ys[indexAt(now+10)],previous=ys[indexAt(now-5)],direction=metric.better==='lower'?-1:1;
  const chart=dialog.querySelector('.response-chart'),W=dialog.clientWidth<500?360:720,H=290,L=68,R=35,T=28,B=55;
  // Ticks round outward to a uniform 1/2/5 interval, with no fractional tick drift.
  const xstep=niceStep(xs.at(-1)-xs[0]),xmin=Math.floor(xs[0]/xstep)*xstep,xmax=Math.ceil(xs.at(-1)/xstep)*xstep;
  const low=Math.min(...ys),high=Math.max(...ys);
  // Absolute quantities (damage points, model units) get a fixed axis from 0 to the rounded-up highest value: steps of
  // 10 for damage, one round step for units. Ratios, times and angles zoom to the curve's range.
  const unit=curve.absolute[curve.series.indexOf(metric)],absolute=['pts','units'].includes(unit)&&low>=0;
  const ystep=absolute?(unit==='pts'?10:niceStep(high||1)):niceStep(high-low||Math.max(1,Math.abs(high))*.2);
  const ymin=absolute?0:Math.floor(low/ystep)*ystep,ymax=Math.max(ymin+ystep,Math.ceil(high/ystep)*ystep);
  const x=v=>L+(v-xmin)/(xmax-xmin)*(W-L-R),y=v=>T+(ymax-v)/(ymax-ymin)*(H-T-B);
  chart.setAttribute('viewBox',`0 0 ${W} ${H}`);chart.setAttribute('preserveAspectRatio','none');chart.replaceChildren();
  if(points)chart.append(svg('rect',{class:'chart-band',x:x(now),y:T,width:Math.max(0,x(now+5)-x(now)),height:H-T-B}));
  for(let value=ymin;value<=ymax+ystep/2;value+=ystep)chart.append(svg('line',{class:'chart-grid',x1:L,x2:W-R,y1:y(value),y2:y(value)}),svg('text',{class:'chart-axis-label',x:L-7,y:y(value)+4,'text-anchor':'end'},fmt(value,4)));
  for(let value=xmin;value<=xmax+xstep/2;value+=xstep)chart.append(svg('line',{class:'chart-grid',x1:x(value),x2:x(value),y1:T,y2:H-B}),svg('text',{class:'chart-axis-label',x:x(value),y:H-B+18,'text-anchor':'middle'},fmt(value,1)));
  chart.append(svg('text',{class:'chart-caption',x:L,y:12},metric.label+' ('+metric.unit+')'),svg('text',{class:'chart-axis-label',x:W/2,y:H-3,'text-anchor':'middle'},curve.x_label));
  chart.append(svg('path',{class:'chart-series',d:ys.map((v,i)=>`${i?'L':'M'}${x(xs[i])},${y(v)}`).join(' ')}));
  chart.append(svg('line',{class:'chart-marker',x1:x(now),x2:x(now),y1:T,y2:H-B,'data-marker':'current'}),svg('circle',{class:'chart-point',cx:x(now),cy:y(current),r:4}),svg('text',{class:'chart-marker-label',x:Math.max(L+5,Math.min(W-R-110,x(now)+7)),y:T+11},curve.current_label+' '+fmt(now)+(curve.x_unit&&curve.kind!=='stat'?' '+curve.x_unit:'')));
  const cursor=svg('line',{class:'chart-cursor',x1:0,x2:0,y1:T,y2:H-B}),dot=svg('circle',{class:'chart-cursor-point',cx:0,cy:0,r:3});chart.append(cursor,dot);
  const benefit=v=>current!==0?direction*(v-current)/Math.abs(current)*100:null;
  const tone=t(metric.better==='lower'?'Lower is better':metric.better==='higher'?'Higher is better':'Neither direction is better');
  if(!points){
   // Slider and distance curves: the current value and the range the curve covers.
   const low=Math.min(...ys),high=Math.max(...ys);
   dialog.querySelector('.curve-investment').innerHTML=[[t('Now'),current,tone],[t('Lowest'),low,t('at {value}',{value:fmt(xs[ys.indexOf(low)])+' '+curve.x_unit})],[t('Highest'),high,t('at {value}',{value:fmt(xs[ys.indexOf(high)])+' '+curve.x_unit})]]
    .map(([label,value,note])=>`<div><span>${label}</span><strong>${fmt(value)} <small>${esc(metric.unit)}</small></strong><p>${esc(note)}</p></div>`).join('');
   dialog.querySelector('.curve-marginal').textContent='';
  }else{
  dialog.querySelector('.curve-investment').innerHTML=[[t('Now'),current],[t('+{n} points',{n:5}),next5],[t('+{n} points',{n:10}),next10]].map(([label,value],i)=>`<div><span>${label}</span><strong>${fmt(value)} <small>${esc(metric.unit)}</small></strong>${i?`<p>${signed(value-current)} ${esc(metric.unit)}${benefit(value)!==null?' / '+t('{percent}% better',{percent:fmt(benefit(value),2)}):''}</p>`:`<p>${tone}</p>`}</div>`).join('');
  const previousGain=direction*(current-previous),nextGain=direction*(next5-current);let marginal;
  if(Math.abs(nextGain)<1e-9)marginal=t('The next 5 points change nothing here.');
  else if(nextGain<0)marginal=t('The next 5 points make this stat worse.');
  else if(previousGain>1e-9)marginal=t('The next 5 points give {percent}% of what the last 5 gave.',{percent:fmt(nextGain/previousGain*100,1)});
  else marginal=t('The next 5 points improve this stat by {value}.',{value:`${fmt(nextGain)} ${metric.unit}`});
  dialog.querySelector('.curve-marginal').textContent=marginal;
  }
  const axisX=svg('text',{class:'chart-readout',y:H-B+33,'text-anchor':'middle'}),axisY=svg('text',{class:'chart-readout',x:L+5});chart.append(axisX,axisY);
  function inspect(index){index=Math.max(0,Math.min(xs.length-1,index));cursor.setAttribute('x1',x(xs[index]));cursor.setAttribute('x2',x(xs[index]));dot.setAttribute('cx',x(xs[index]));dot.setAttribute('cy',y(ys[index]));axisX.setAttribute('x',Math.max(L+30,Math.min(W-R-30,x(xs[index]))));axisX.textContent=fmt(xs[index])+(curve.x_unit?' '+curve.x_unit:'');axisY.setAttribute('y',Math.max(T+14,Math.min(H-B-7,y(ys[index])-8)));axisY.textContent=fmt(ys[index])+' '+metric.unit;chart.setAttribute('aria-label',axisX.textContent+', '+axisY.textContent);chart.dataset.inspectedIndex=index;}
  chart.tabIndex=0;chart.onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();inspect(event.key==='Home'?0:event.key==='End'?xs.length-1:Number(chart.dataset.inspectedIndex)+(event.key==='ArrowRight'?1:-1));}};
  chart.onpointermove=event=>{const rect=chart.getBoundingClientRect(),position=(event.clientX-rect.left)/rect.width*W;inspect(indexAt(xmin+(position-L)/(W-L-R)*(xmax-xmin)));};inspect(currentIndex);
 }
}

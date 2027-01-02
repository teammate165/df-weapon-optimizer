// The results of a search: the build picker, what each build gains and costs, its parts list, and its preview on the workbench.
import {budgetBar} from './generate-run.mjs?v=78cfe0d13647c58b';
import {majorStatGroups} from './stat-definitions.js?v=78cfe0d13647c58b';
import {detailedStats} from './detailed-stats.mjs?v=78cfe0d13647c58b';
import {formatDetailed} from './detailed-limits.js?v=78cfe0d13647c58b';
import {customStatLabel} from './custom-objective.js?v=78cfe0d13647c58b';
import {tuningDisplay,tuningLabel} from './part-labels.js?v=78cfe0d13647c58b';
import {$,esc} from './ui/dom.js?v=78cfe0d13647c58b';
import {fmt} from './ui/format.js?v=78cfe0d13647c58b';
import {t} from './ui/i18n.js?v=78cfe0d13647c58b';

/** `state`: the page's; `redraw()`: its stats and graph; `equip(run,row)` and `save(build,suffix)`: Apply build and Save build. */
export function createResults({state,evaluate,names,modeName,goalName,slotName,slotRank,mounted,controlsAt,objectiveRequest,status,setGenerateAction,scoreInfo,redraw,equip,save,getCode}){
 let solutionPreviewSerial=0;
 const solutionPreviewCache=new Map();
 async function previewSolution(run,row){
  if(!row||row.status!=='best_found'){solutionPreviewSerial++;state.solutionPreview=null;state.solutionPreviewLoading=false;redraw();return;}
  const payload={weapon_id:run.weapon_id,mode:run.mode,config:row.config,tunes:row.tunes,shot_count:run.request?.shot_count??20,...objectiveRequest(run.request??run)};
  const key=JSON.stringify(payload);
  if(state.solutionPreview?.key===key){state.solutionPreview.label=solutionName(row);redraw();renderChecklist();return;}
  const serial=++solutionPreviewSerial;
  state.solutionPreview=null;state.solutionPreviewLoading=true;redraw();
  let pending=solutionPreviewCache.get(key);
  if(!pending){pending=evaluate(payload);solutionPreviewCache.set(key,pending);}
  try{
   const model=await pending;
   if(serial!==solutionPreviewSerial||state.results!==run)return;
   state.solutionPreview={key,model,label:solutionName(row)};state.solutionPreviewLoading=false;
   if(state.tab==='optimizer'){redraw();renderChecklist();}
  }catch(error){
   solutionPreviewCache.delete(key);
   if(serial!==solutionPreviewSerial||state.results!==run)return;
   state.solutionPreview=null;state.solutionPreviewLoading=false;redraw();status(t(error.message),true);
  }
 }
 const solutionScore=(run,row)=>run.score_direction==='higher'?row.score:100-row.score;
 const solutionName=row=>({'No compromise':'Max','Best price/performance':'Balanced','Cheapest':'Min','best performance':'Max',cheap:'Min',mid:'Balanced',expensive:'Max'}[row.label]??row.label);
 function renderedDetailedLimits(row,limits){
  if(!limits||!row.detailedValues)return '';
  const items=Object.entries(limits).map(([id,target])=>{
   const stat=detailedStats[id],actual=formatDetailed(id,row.detailedValues[id]);
   return `<li>${esc(t(stat.label))} <strong>${esc(actual)}</strong> (${stat.direction==='max'?'&le;':'&ge;'} ${esc(formatDetailed(id,target))})</li>`;
  });
  return `<ul class="detailed-limit-results" aria-label="${esc(t('Stat limits met'))}">${items.join('')}</ul>`;
 }
 function render(){
  scoreInfo.hide();
  const run=state.results,rows=run.results,row=rows[state.resultIndex];
  const auto=run.auto_budget,rank=auto?{Min:0,Balanced:1,Max:2}:{Max:0,'Alternate 1':1,'Alternate 2':2,Balanced:1,Min:2};
  const ordered=rows.map((r,i)=>({r,i})).sort((a,b)=>(rank[solutionName(a.r)]??3)-(rank[solutionName(b.r)]??3));
  const max=rows.find(r=>r.label==='Max'),weapon=state.catalog.weapons.find(w=>w.id===run.weapon_id);
  // Operations counts the gun into the price; Detonation shows mod budget points.
  const total=run.mode==='sol'&&Number.isFinite(weapon?.price),price=r=>r.status!=='best_found'||run.mode==='mp'?'':!Number.isFinite(r.cost)?t('Unpriced'):fmt(total?r.cost+weapon.price:r.cost,0);
  const picker=rows.length>1?`<div class="result-picker strip">${ordered.map(({r,i})=>`<button type="button" data-result="${i}" aria-pressed="${state.resultIndex===i}">${esc(t(solutionName(r)))}<small>${esc(price(r))}</small></button>`).join('')}</div>`:'';
  const gap=row.proof==='Best found'&&Number.isFinite(row.gap)?` (${t('gap {gap}',{gap:fmt(row.gap,row.label==='Min'?0:4)})})`:'';
  const meaning=row.proof==='Proven optimal'&&!auto?'Every legal build was checked: none does better.':row.proof!=='Best found'?'Every legal build was checked.':'The best build found before the search ended. A better one may exist.';
  const context=`<p class="solution-context"><span class="solution-for">${esc(names.full(run.weapon_id))}, ${esc(modeName(run.mode))}</span>${row.proof?`<strong>${esc(t(row.proof)+gap)}</strong> <span>${esc(t(meaning))}</span>`:''}</p>`;
  const cap=run.pattern_constraint;
  const pattern=cap?`<p class="helper" id="pattern-constraint-result">${row.status==='best_found'?`${fmt(row.components.pattern)} / `:''}${fmt(cap.maximum)}</p>`:'';
  // Custom: each priority-list entry's exact value, in list order.
  const custom=run.objective&&row.objective_values?`<p class="helper" id="custom-objective-result">${run.objective.map(({stat},i)=>`${esc(customStatLabel(stat))} ${fmt(row.objective_values[i],3)}`).join(', ')}</p>`:'';
  const versus=row.differences?.length?`<p class="helper" id="alternate-result">${esc(row.trade_versus_max?t('{n} main parts differ from Max. Felt recoil × speed is {percent}% of Max\'s; lower is better.',{n:row.differences[0],percent:fmt(100*row.trade_versus_max,1)}):t('{n} main parts differ from Max. Score {score}.',{n:row.differences[0],score:fmt(solutionScore(run,row)-solutionScore(run,max))}))}</p>`:'';
  const round=run.all_round,stock=round?.base==='AKM'?"of a stock AKM's":'of its own stock';
  // Auto budget: what the next dearer build costs and gains.
  const cheaper=auto&&(row.label==='Max'&&rows.find(r=>r.label==='Balanced')||row.label!=='Min'&&rows.find(r=>r.label==='Min'));
  const gained=()=>row.objective_values?t('{stat} goes from {from} to {to}.',{stat:customStatLabel(run.objective[0].stat),from:fmt(cheaper.objective_values[0],1),to:fmt(row.objective_values[0],1)})
   :round?.level?t('Felt recoil × speed is {percent}% of that build\'s; lower is better.',{percent:fmt(100*(row.trade_versus_max??1)/(cheaper.trade_versus_max??1),1)})
   :t('Recoil feels {percent}% weaker.',{percent:fmt(100*(1-Math.sqrt(row.loss/cheaper.loss)),1)});
  const step=cheaper?`<p class="helper" id="auto-step">${esc(t('Costs {cost} more than {label}.',{cost:fmt(row.cost-cheaper.cost,0),label:t(cheaper.label)}))} ${esc(gained())}</p>`:'';
  const change=row.versus_max;
  const quick=change?`<p class="helper" id="quick-result">${esc(t('Recoil feels {percent}% stronger than the lowest possible. In return, ADS time goes from {time0} to {time1} ms and ADS movement from {speed0} to {speed1} m/s.',{percent:fmt(100*(change.felt_recoil-1),1),time0:fmt(change.ads_time[0],0),time1:fmt(change.ads_time[1],0),speed0:fmt(change.ads_speed[0],2),speed1:fmt(change.ads_speed[1],2)}))}</p>`:run.quick_note?`<p class="helper" id="quick-note">${esc(t(run.quick_note))}</p>`:'';
  const allRound=!round?'':round.level?`<p class="helper" id="all-round-result">${esc(round.base==='bolt'?t('Felt recoil is {felt}% of its own stock (no limit for bolt actions).',{felt:fmt(100*(row.felt??round.felt),1)}):t(`Felt recoil is {felt}% ${stock} (limit {limit}%).`,{felt:fmt(100*(row.felt??round.felt),1),limit:fmt(100*round.level,0)}))} ${esc(round.moveGoal?t('Moves at least {speed} m/s while aiming.',{speed:fmt(round.moveGoal,2)}):t('No build that fits moves 2.15 m/s while aiming.'))}</p>`
   :`<p class="helper" id="all-round-result">${esc(!round.tried?t('All-Round leaves out the bow, so this is the Low Recoil result.'):round.base==='bolt'?t('No build fits All-Round\'s limits, so this is the Low Recoil result.'):t(`No steady enough build gets down to {limit}% ${stock} recoil, so this is the Low Recoil result.`,{limit:fmt(100*round.tried,0)}))}</p>`;
  // What All-Round's certificate says: the trade is proven to 1%, and the build shown gives up the rest for steadiness.
  const claim=!round?.level||!row.certified?'':auto&&row.label==='Max'?t('Trades within 3% of the best. No cheaper build comes within 1.7%.'):row.label==='Balanced'?t('No build priced between Min and Max is better value by over 3% of its trade.')
   :[row.label==='Min'?t('No cheaper build fits the limits, and the best trade at this price is proven to within 1%.'):row.differences?t('Among the builds that differ from each better result in 3 or more main parts, the best trade is proven to within 1%.'):t('The best trade itself is proven to within 1%.'),
    t(row.steadiest?'This build is within 3% of it: the steadiest of those that trade nearly as well.':'This build is within 3% of it: the steadiest found so far of those that trade nearly as well.'),
    t(`Steadiness counts down to {floor}% ${stock} felt recoil.`,{floor:fmt(100*round.floor,0)})].join(' ');
  const claimMarkup=claim?`<p class="helper" id="all-round-claim">${esc(claim)}</p>`:'';
  const note=run.auto_note?`<p class="helper" id="auto-note">${esc(t(run.auto_note))}</p>`:run.alternates_note?`<p class="helper" id="alternates-note">${esc(t(run.alternates_note))}</p>`:'';
  const solver=run.solver?.name==='rust'?`<p class="helper" id="rust-result">${run.solver.engine==='wasm'?'WASM':'Rust (local)'} &middot; ${esc((run.solver.stats?.nodes??0).toLocaleString())} nodes &middot; model ${esc(run.solver.stamp?.data_hash??'')} &middot; ${esc(Object.entries(run.solver.labels??{}).map(([label,status])=>`${label} ${status==='certified'?'certified':'Best found'}`).join(', '))}</p>`:'';
  const found=row.status==='best_found';
  const score=found?`<p class="helper relative-score">${esc(t('Relative score'))} <strong>${fmt(solutionScore(run,row))}</strong> <button type="button" class="optimizer-score-info result-score-info" aria-label="${esc(t('What relative score means'))}" aria-expanded="false">i</button></p>`:'';
  const details=`<details class="search-details"><summary>${esc(t('Search details, {time} s',{time:fmt(run.elapsed_ms/1000,1)}))}</summary>${score}${round?.level?allRound:''}${versus}${quick}${pattern}${solver}</details>`;
  const reason=t(row.reason??'');
  // Operations: the typed budget, none with Auto budget. Detonation: the gun's mod budget.
  const limit=auto?NaN:total?run.total_budget:weapon?.tier?.gunsmithLimit,paid=total?row.cost+weapon.price:row.cost;
  const known=Number.isFinite(row.cost)&&Number.isFinite(limit);
  const under=[...total&&found?[[t('Gun'),weapon.price],[t('Attachments'),row.cost]].map(([label,value])=>`<span>${esc(label)} <b>${fmt(value,0)}</b></span>`):[]].join('');
  const paidMarkup=!price(row)?'':`<div id="result-price" class="budget result-price"><span>${esc(t('Price'))}</span><strong>${price(row)}${known?` / ${fmt(limit,0)}`:''}</strong>${known?budgetBar(paid,limit):''}${under?`<small>${under}</small>`:auto&&!total?`<small>${esc(t('Gun price unavailable'))}</small>`:''}</div>`;
  const gains=`<h3>${esc(t('Compared with the stock gun'))}</h3><ul id="result-gains" class="result-gains"></ul>`;
  // The tiles already show the parts, except on a phone, where they are on another screen.
  const parts=`<details id="build-list" class="build-list" ${state.partsOpen??matchMedia('(max-width:760px)').matches?'open':''}><summary>${esc(t('Parts list ({n}), to follow in the game',{n:row.config?.length??0}))}</summary><ol id="build-parts" class="build-parts"></ol></details>`;
  $('results').innerHTML=picker+context+claimMarkup+(round&&!round.level&&found?allRound:'')+note+step+(found?`${gains}${paidMarkup}${custom}${renderedDetailedLimits(row,run.stat_limits)}<div class="solution-actions"><button type="button" class="primary" data-apply="${state.resultIndex}">${esc(t('Apply build'))}</button><button type="button" class="solution-save" id="save-result-build">${esc(t('Save build'))}</button><button type="button" id="get-build-code">${esc(t('Get code'))}</button></div>${parts}`:`<h3>${esc(t(row.status==='unavailable'?'No other build':row.status==='unresolved'?'The search did not finish':'No matching build'))}</h3><p class="helper">${esc(reason)}</p>`)+details;
  if(found){$('build-list').ontoggle=event=>{state.partsOpen=event.target.open;};}
  document.querySelectorAll('[data-result]').forEach(button=>button.onclick=()=>{state.resultIndex=Number(button.dataset.result);render();});
  const apply=$('results').querySelector('[data-apply]');setGenerateAction(Boolean(apply));
  if(apply)apply.onclick=()=>equip(run,row);
  const scoreButton=$('results').querySelector('.result-score-info');
  if(scoreButton){const hide=()=>scoreInfo.hide(),explain=()=>scoreInfo.show(scoreButton,`<strong>${esc(t('Relative score'))}</strong><p>${esc(t('How much better this build does at {goal} than the stock gun, which scores 0. Higher is better. It is not one of the game\'s stats.',{goal:goalName()}))}</p>`);
   scoreButton.onmouseenter=explain;scoreButton.onfocus=explain;scoreButton.onclick=explain;scoreButton.onmouseleave=hide;scoreButton.onblur=hide;}
  if(state.tab==='optimizer')previewSolution(run,row);
  renderGains();
  if($('save-result-build'))$('save-result-build').onclick=()=>save(...shown());
  if($('get-build-code'))$('get-build-code').onclick=()=>getCode(shown()[0]);
 }

 // What the build gains and gives up: Performance's points. The rows are there before the numbers, so nothing below them moves.
 function renderGains(){
  const list=$('result-gains'),stats=state.solutionPreview?.model.stats;if(!list)return;
  list.innerHTML=majorStatGroups.map(({title,key})=>{
   const from=stats?.base.panel[key],to=stats?.current.panel[key],change=to-from;
   return `<li><span>${esc(t(title))}</span><span>${stats?`${fmt(from,0)} → ${fmt(to,0)}`:'…'}</span><em class="${change<0?'loss':change>0?'benefit':''}">${stats?(change>0?'+':'')+fmt(change,0):''}</em></li>`;
  }).join('');
 }
 // The result as a list to follow in the game: one line per part, a part before what mounts on it, with its tuning.
 function renderChecklist(){
  const list=$('build-parts'),model=state.solutionPreview?.model;renderGains();if(!list||!model)return;
  const slots=new Map(model.build.slots.map(slot=>[slot.slotPath,slot]));
  const rank=path=>path.split('/').map((_,i,parts)=>slotRank(slots.get(parts.slice(0,i+1).join('/'))));
  const parts=model.build.mounted.filter(part=>part.source==='equipped').map(part=>({...part,rank:rank(part.slotPath)}))
   .sort((a,b)=>{const at=a.rank.findIndex((value,i)=>value!==b.rank[i]);return at<0?a.rank.length-b.rank.length:(a.rank[at]-(b.rank[at]??-1));});
  list.innerHTML=parts.map(({slotPath,itemId})=>{
   const tuning=controlsAt(model,slotPath).map(control=>`${tuningLabel(control)} ${tuningDisplay(control,control.value)}`).join(', '),before=mounted(slotPath);
   const changed=!(before?.source==='equipped'&&before.itemId===itemId);
   return `<li class="${changed?'changed':''}"><span>${esc(slots.has(slotPath)?slotName(slots.get(slotPath)):'')}</span><strong>${esc(names.short(itemId))}</strong>${tuning?`<small>${esc(tuning)}</small>`:''}</li>`;
  }).join('')||`<li>${esc(t('The stock gun, with no attachments.'))}</li>`;
 }
 /** The found build on screen and its label, or null while the gun shown is the equipped one. */
 function shown(){
  const run=state.results,row=run?.results[state.resultIndex];
  if(state.tab!=='optimizer'||row?.status!=='best_found')return null;
  return [{weapon_id:run.weapon_id,mode:run.mode,config:structuredClone(row.config),tunes:structuredClone(row.tunes),shot_count:run.request?.shot_count??20,locked_slots:run.request?.locked_slots??(run.request?.fixed??[]).map(f=>f.slotPath),...objectiveRequest(run.request??run)},solutionName(row)];
 }
 /** Drops the previews, also one still loading. */
 function forget(){solutionPreviewSerial++;solutionPreviewCache.clear();state.solutionPreview=null;state.solutionPreviewLoading=false;}
 return {render,forget,shown};
}

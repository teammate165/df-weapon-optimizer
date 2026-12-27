import {attachmentBudget, createGenerateRun, slotState} from './generate-run.mjs';
import {createClient} from './deployment.js';
import {imageLoaded,prepareImageCache} from './image-loading.js';
import {createSavedBuildStore,savedScoringNote} from './saved-builds.js';
import {decodeBuildCode,parseBuildCode} from './build-code.js';
import {slotIcons} from './assets/slot-icons.js';
import {portraits} from './assets/portraits.js';
import {statChanges,groupStatChanges,tacticalBenefits} from './part-comparisons.js';
import {majorStatGroups,cardSections,statDefinition} from './stat-definitions.js';
import {createStatResponseView} from './stat-response-view.js';
import {createRecoilChart} from './recoil-chart.js';
import {createWeaponImage} from './weapon-layers.js';
import {defaultRecoilWeights,distributeWeightPoints} from './optimizer_weights.mjs';
import {detailedStats,familyConflict} from './detailed-stats.mjs';
import {createDetailedLimits,formatDetailed} from './detailed-limits.js';
import {createCustomObjective,customStatLabel} from './custom-objective.js';
import {$,esc,setPressed,bindToggleGroup} from './ui/dom.js';
import {fmt,plural} from './ui/format.js';
import {initDialogs,openDialog} from './ui/dialog.js';
import {createPopover} from './ui/popover.js';
initDialogs();
const detailedLimits=createDetailedLimits($('detailed-limits'),()=>{
 $('detailed-limit-status').hidden=!detailedLimits.active();
 syncSearchMethod();updateLimitFeedback();updateActions();
});
const updateWeaponImage=createWeaponImage({canvas:$('gun-assembly'),fallback:$('gun-image'),caption:$('gun-image-caption')});
const state={catalog:null,model:null,config:[],tunes:{},locks:new Set(),slot:null,preview:null,previewSerial:0,previewLoading:false,busy:false,tab:'builder',results:null,resultIndex:0,solutionPreview:null,solutionPreviewLoading:false};
const forbiddenParts=new Set();
const labels={rearGrip:'Pistol grip',barrel:'Barrel',stock:'Stock',magazine:'Magazine',scope:'Optic',muzzle:'Muzzle',foregrip:'Foregrip',functional:'Rail accessory',unique:'Component'};
const sockets={1:'Pistol grip',2:'Barrel',3:'Stock',4:'Handguard',5:'Magazine',6:'Muzzle',7:'Front sight',8:'Foregrip',9:'Rear sight',10:'Rail bipod',11:'Optic',12:'Magazine',13:'Rear optic',14:'Tactical',15:'Front rail',16:'Rear rail',17:'Top rail',18:'Bottom rail',19:'Left rail',20:'Right rail',21:'Optic mount',22:'Unique',23:'Upgrade kit',24:'Aux optic',25:'Aux optic',26:'Aux optic',27:'Handguard',28:'Stock pad',29:'Cheek rest',30:'Grip patch',31:'Side sight',32:'Top patch',33:'Bottom patch',34:'Left patch',35:'Right patch',36:'Barrel bipod',37:'Handguard kit',38:'Stock kit',39:'Barrel kit',40:'Top sight',41:'Raised sight',43:'Grip mount',44:'Magwell',45:'Lens hood',46:'Upper guard',47:'Gas system',48:'Hammer',49:'Trigger',50:'Raised sight',51:'Heat shield',52:'Bolt',53:'Pistol grip',54:'Charging handle',55:'Bowstring',56:'Grip panel',57:'Bow limbs',58:'Bow sight',59:'Arrow rest',60:'Stabilizer',61:'Release',62:'Lever',63:'Guard sight',64:'Guard sight',65:'Handguard',66:'Magazine',67:'Stock',68:'Pistol grip',69:'Raised sight',70:'Left rail',71:'Right rail',72:'Barrel',73:'Ammo',74:'Bowstring',75:'Stock',76:'Bolt kit',77:'Muzzle',78:'Line',79:'Reel',100:'Conflict',150:'Charm'};
const name=id=>state.catalog?.weapons.find(w=>w.id===id)?.name??state.catalog?.names[id]??id;
const category=slot=>state.catalog.slots[slot.options[0]??slot.defaultItemId]??'unique';
// The MEO Micro Sight Riser exposes its sight as another Optic socket (11) where
// other risers use Raised sight sockets (41, 50). An optic mounted on an optic is
// a raised sight: show it as socket 41 so it is named and placed like the others.
const displaySocket=slot=>slot.socketId===11&&slot.slotPath.split('/').slice(0,-1).includes('11')?41:slot.socketId;
const slotName=slot=>sockets[displaySocket(slot)]??labels[category(slot)]??category(slot);
const selectedSlot=()=>state.model?.build.slots.find(s=>s.slotPath===state.slot);
const mounted=path=>state.model?.build.mounted.find(m=>m.slotPath===path);
const equippedId=()=>mounted(state.slot)?.source==='equipped'?mounted(state.slot).itemId:'';
const request=()=>({weapon_id:$('weapon').value,mode:$('mode').value,config:state.config,tunes:state.tunes,shot_count:Number($('shots').value),...legacyFlag()});
const legacyFlag=()=>$('allow-legacy').checked?{allow_legacy:true}:{};
const equippedRequest=()=>({...request(),...state.appliedObjective});
const viewed=()=>state.preview?.model??(state.tab==='optimizer'?state.solutionPreview?.model:null)??state.model;
const showStatResponse=createStatResponseView({load:r=>api('evaluate',r),getContext:()=>{const model=viewed();return{weapon_id:model.stats.weaponId,weapon_name:state.catalog.weapons.find(w=>w.id===model.stats.weaponId)?.name??model.stats.weaponId,mode:model.stats.mode,config:model.build.config,tunes:model.tunes,base:model.stats.base,current:model.stats.current};}});
function status(message,error=false){$('status').textContent=message;$('status').title=message;$('status').classList.toggle('error',error);}
const api=createClient();
const {defaultTimeLimit}=api.capabilities;
if(defaultTimeLimit!==undefined)$('solver-time-limit').value=defaultTimeLimit;
// The Rust solver runs only beside the local server; the Pages client has no such capability.
if(api.capabilities.rustSolver){
 $('optimizer-search-method').insertAdjacentHTML('afterbegin','<option value="rust">Rust (local)</option>');
}
const customObjective=createCustomObjective($('custom-objective'),()=>{updateWeightControls();updateOptimizerSummaries();});
function setBusy(value){state.busy=value;document.querySelectorAll('button,input,select').forEach(el=>el.disabled=value);$('generate').hidden=Boolean(state.searchController);$('cancel-generate').hidden=!state.searchController;$('cancel-generate').disabled=!state.searchController||state.searchController.signal.aborted;document.body.setAttribute('aria-busy',String(value));if(!value){detailedLimits.refreshPicker();updateActions();}}
function updateLimitFeedback(message){
 $('detailed-limit-status').textContent=message??(detailedLimits.valid()
  ?'Limits will be checked when you generate.':'Enter a nonnegative value for each sub stat limit.');
}
function setGenerateAction(applicable){$('generate').classList.toggle('primary',!applicable);$('generate').textContent=applicable?'Search again':'Generate best build';}
function clearResults(){setGenerateAction(false);foldSettings(true);updateLimitFeedback();updateSearchNote();hideAccuracyInfo();solutionPreviewSerial++;solutionPreviewCache.clear();state.solutionPreview=null;state.solutionPreviewLoading=false;state.results=null;$('results').replaceChildren();}
function clearPreview(){state.previewSerial++;state.preview=null;state.previewLoading=false;$('preview-summary').hidden=true;}
const showPane=bindToggleGroup(document.querySelectorAll('.mobile-nav [data-pane]'),'pane',value=>{document.querySelector('.workspace').dataset.pane=value;});
function pane(value){document.querySelector('.workspace').dataset.pane=value;showPane(value);}
function tab(value){clearPreview();state.tab=value;for(const id of ['builder','optimizer']){$(`${id}-panel`).hidden=id!==value;$(`${id}-tab`).setAttribute('aria-selected',String(id===value));$(`${id}-tab`).tabIndex=id===value?0:-1;}if(state.model){renderTuning();renderStats();drawGraph();updateActions();}if(value==='optimizer')pane('parts');}
for(const id of ['builder','optimizer']){$(`${id}-tab`).onclick=()=>tab(id);$(`${id}-tab`).onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'builder':e.key==='End'?'optimizer':id==='builder'?'optimizer':'builder';tab(next);$(`${next}-tab`).focus();}};}
bindToggleGroup(document.querySelectorAll('.slot-groups [data-slot-group]'),'slotGroup',group=>{$('gun-canvas').dataset.slotGroup=group;});
function asset(id){if(Object.hasOwn(portraits,id)&&portraits[id]===null)return null;const source=state.model?.display?.[id]?.imagePath??portraits[id];return source?new URL(source,'https://dfttk.com/').href:`https://playerhub.df.qq.com/playerhub/60004/object/${encodeURIComponent(id)}.png`;}
function slotIcon(label){const s=label.toLowerCase();let path='M12 3 21 8v9l-9 5-9-5V8Z M8 10h8v6H8Z';if(s.includes('grip'))path='M7 3h11v5h-3l-2 13H7l2-13H7Z';else if(s.includes('stock'))path='M3 7h7l5-3h6v16h-4l-7-7H3Z M6 7v6';else if(s.includes('barrel')||s.includes('muzzle'))path='M2 9h17v6H2Z M19 7h3v10h-3 M6 9v6 M9 9v6';else if(s.includes('mag'))path='M7 3h10v8l3 8-8 3-4-10Z M10 7h4 M11 11h4 M12 15l4-1';else if(s.includes('optic')||s.includes('sight'))path='M4 7h16v9H4Z M4 7C0 7 0 16 4 16 M20 7c4 0 4 9 0 9 M9 16v4h7v-4 M8 4v3 M15 4v3';else if(s.includes('rail')||s.includes('patch'))path='M3 9h18v6H3Z M5 5v4 M9 5v4 M13 5v4 M17 5v4 M5 15v4 M9 15v4 M13 15v4 M17 15v4';return `<svg class="fallback-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`;}
const rarityClass=id=>({'红':'red','橙':'red','金':'red','紫':'purple','蓝':'blue','绿':'green'}[state.model?.display?.[id]?.rarityId]??'');
function portrait(id,fallback='—',socketId,eager=true){
 const rarity=rarityClass(id);
 const url=id?asset(id):null;
 return `<span class="portrait ${url&&!imageLoaded(url)?'image-loading':''} ${url?'':'empty'} ${rarity?'rarity-'+rarity:''}">${socketId===undefined?slotIcon(fallback):defaultSlotIcon(socketId)}${url?`<img src="${esc(url)}" alt="" loading="${eager?'eager':'lazy'}" decoding="async">`:''}</span>`;
}
document.addEventListener('error',event=>{if(event.target.tagName==='IMG')event.target.classList.add('failed');},true);
async function evaluate({reset=false}={}){
 cancelLiveCalibration();
 clearPreview();if(reset){state.appliedObjective=null;state.config=[];state.tunes={};state.locks.clear();forbiddenParts.clear();state.slot=null;}
 setBusy(true);status('Resolving loadout…');
 try{const model=await api('evaluate',equippedRequest());adopt(model);status('');}
 catch(error){if(state.model){state.config=structuredClone(state.model.build.config);state.tunes=structuredClone(state.model.tunes);$('mode').value=state.model.stats.mode;$('weapon').value=state.model.stats.weaponId;$('shots').value=state.model.stats.current.recoil.adsTrajectory.length;render();}status(error.message,true);}
 finally{setBusy(false);}
}
function adopt(model){
 const old=state.model;
 // Context changes also enter here through saved builds. Invalidate pending
 // solution requests before the new model can render an old workspace preview.
 if(old&&old.stats.weaponId!==model.stats.weaponId){clearPreview();clearResults();}
 state.model=model;state.config=structuredClone(model.build.config);state.tunes=structuredClone(model.tunes);
 state.locks=new Set([...state.locks].filter(path=>model.build.slots.some(s=>s.slotPath===path)&&
  (!old||slotState(model.build,path).itemId===slotState(old.build,path).itemId&&slotState(model.build,path).keepDefault===slotState(old.build,path).keepDefault)));
 if(!model.build.slots.some(s=>s.slotPath===state.slot)){state.slot=model.build.slots[0]?.slotPath??null;$('part-search').value='';}
 render();
}
function render(){
 detailedLimits.update(state.model.stats.current,state.model.ignored_stat_ids??[]);
 customObjective.setUnavailable(state.model.ignored_stat_ids??[]);
 const mode=$('mode').value,w=state.catalog.weapons.find(w=>w.id===$('weapon').value);
 $('weapon-name').textContent=w.name;$('price-note').hidden=mode!=='sol';
 $('operations-budgets').hidden=mode!=='sol';
 renderParts();renderTuning();renderStats();drawGraph();updateActions();updatePreset();
}
// Mod cost readout. While a result is previewed it shows that build's cost.
function renderCap(){
 const mode=$('mode').value,w=state.catalog.weapons.find(w=>w.id===$('weapon').value),m=solutionModel()??state.model;
 $('cap').classList.toggle('preview',Boolean(solutionModel()));
 $('cap').innerHTML=(solutionModel()?'PREVIEW · ':'')+(mode==='bd'?`TIER ${esc(w.tier?.tier)} · MODS <strong class="${m.cost>w.tier?.gunsmithLimit?'negative':''}">${fmt(m.cost,0)} / ${fmt(w.tier?.gunsmithLimit,0)}</strong> · TOTAL <strong>${fmt(m.cost+w.tier.price,0)}</strong>`:mode==='mp'?'WARFARE <strong>No budget</strong>':`MOD COST <strong>${fmt(m.cost,0)}</strong> · TOTAL <strong>${Number.isFinite(w.price)?fmt(m.cost+w.price,0):'Unavailable'}</strong>`);
}
function defaultSlotIcon(socketId){
 const index=slotIcons.slots[socketId];if(index===undefined)return `<span class="slot-symbol">${slotIcon(sockets[socketId]??'Component')}</span>`;
 const x=index%slotIcons.columns*100/(slotIcons.columns-1),y=Math.floor(index/slotIcons.columns)*100/(slotIcons.rows-1);
 return `<span class="default-slot-icon" aria-hidden="true" style="--slot-x:${x}%;--slot-y:${y}%"></span>`;
}
// The Optimizer tab shows a previewed result on the workbench: its attachments
// fill the tiles (changed ones marked) until the build is applied or cleared.
const solutionModel=()=>state.tab==='optimizer'?state.solutionPreview?.model??null:null;
function renderSlots(){
 const preview=solutionModel(),model=preview??state.model;
 const shown=path=>model.build.mounted.find(m=>m.slotPath===path);
 const rails={top:[],left:[],right:[],bottom:[]};
 const order=[17,19,20,32,34,35,11,21,41,50,69,40,31,6,2,38,3,10,8,5,44,1,30];
 const slots=model.build.slots.map(slot=>({...slot,socketId:displaySocket(slot)})).sort((a,b)=>{const x=order.indexOf(a.socketId),y=order.indexOf(b.socketId);return (x<0?100+a.socketId:x)-(y<0?100+b.socketId:y)||a.slotPath.localeCompare(b.slotPath);});
 const areaFor=slot=>[2,6,77,72,39,4,27,37,46,65].includes(slot.socketId)?'left':[3,38,28,29,67,75].includes(slot.socketId)?'right':[10,8,5,12,44,1,30,53,66,68,43].includes(slot.socketId)?'bottom':'top';
 const topRows={rails:new Map(),patches:new Map(),raised:[],other:[]};
 const railIds=[17,19,20,18],patchIds=[32,34,35,33];
 const raisedIds=[21,41,50,69,40];
 const isRaised=slot=>raisedIds.includes(slot.socketId)||slots.some(parent=>raisedIds.includes(parent.socketId)&&slot.slotPath.startsWith(parent.slotPath+'/'));
 for(const slot of slots){const part=shown(slot.slotPath),explicit=part?.source==='equipped',item=explicit?part.itemId:null;
 const equipped=mounted(slot.slotPath),changed=Boolean(preview)&&(equipped?.source==='equipped'?equipped.itemId:null)!==item;
 const tuned=explicit?controlsAt(model,slot.slotPath):[],values=tuned.map(t=>[tuningLabel(t),tuningDisplay(t,preview?t.value:state.tunes[t.slotPath]?.[t.id]??t.value)]);
 const html=`<button class="slot-tile ${state.slot===slot.slotPath&&!preview?'active':''} ${explicit?'mounted rarity-'+rarityClass(item):''} ${state.locks.has(slot.slotPath)?'locked':''} ${changed?'changed':''}" data-slot="${esc(slot.slotPath)}" aria-pressed="${state.slot===slot.slotPath}" aria-label="${esc(slotName(slot)+' socket '+slot.slotPath)}" title="${esc(slotName(slot)+' / '+slot.slotPath+' / '+(item?name(item):slot.defaultItemId?'Bundled default':'Empty')+values.map(([label,value])=>` / ${label} ${value}`).join(''))}">${item?portrait(item,slotName(slot),slot.socketId):defaultSlotIcon(slot.socketId)}<span class="tile-copy"><strong>${esc(slotName(slot))}</strong><small>${item?esc(name(item)):slot.defaultItemId?'Default':'Empty'}</small>${values.length?`<span class="tile-tune">Tune ${esc(values.map(([,value])=>value).join(' / '))}</span>`:''}</span></button>`;
 const area=areaFor(slot);
 if(area!=='top'){rails[area].push(html);continue;}
 if(railIds.includes(slot.socketId)){
  topRows.rails.set(slot.socketId,(topRows.rails.get(slot.socketId)??'')+html);
 }else if(patchIds.includes(slot.socketId)){
  topRows.patches.set(slot.socketId,(topRows.patches.get(slot.socketId)??'')+html);
 }else if(isRaised(slot)){topRows.raised.push({html,path:slot.slotPath});
 }else if(slot.socketId===11||slot.socketId===31||slot.socketId===14){
  topRows.patches.set(slot.socketId,(topRows.patches.get(slot.socketId)??'')+html);
 }else topRows.other.push(html);
 }
 const cell=(map,id)=>`<div class="accessory-cell" data-socket-cell="${id}">${map.get(id)??''}</div>`;
 const directions=railIds.map((id,i)=>i).filter(i=>topRows.rails.has(railIds[i])||topRows.patches.has(patchIds[i]));
 const extraColumns=Math.max(3+topRows.other.length,topRows.raised.length);
 const columns=directions.length+extraColumns;
 rails.top=[`<div class="accessory-row" data-accessory-row="patches" style="--accessory-columns:${columns}">${directions.map(i=>cell(topRows.patches,patchIds[i])).join('')}<div class="raised-sights" style="grid-column:span ${extraColumns}" aria-label="Raised sights">${topRows.raised.sort((a,b)=>a.path.localeCompare(b.path,undefined,{numeric:true})).map(item=>item.html).join('')}</div></div>`,
 `<div class="accessory-row" data-accessory-row="rails" style="--accessory-columns:${columns}">${directions.map(i=>cell(topRows.rails,railIds[i])).join('')}${[11,31,14].map(id=>cell(topRows.patches,id)).join('')}${topRows.other.map(html=>`<div class="accessory-cell">${html}</div>`).join('')}</div>`];
 for(const area of Object.keys(rails))$(`slots-${area}`).innerHTML=rails[area].join('');
 $('gun-canvas').classList.toggle('solution-preview',Boolean(preview));
 $('solution-badge').hidden=!preview;
 if(preview)$('solution-badge').textContent=`Preview · ${state.solutionPreview.label} · Apply build to equip`;
 renderCap();
 // A previewed result can add slots (a riser's sight) the equipped build lacks.
 document.querySelectorAll('[data-slot]').forEach(button=>button.onclick=()=>{clearPreview();if(state.model.build.slots.some(s=>s.slotPath===button.dataset.slot))state.slot=button.dataset.slot;$('part-search').value='';tab('builder');renderSlots();renderParts();renderTuning();renderStats();drawGraph();updateActions();pane('parts');status(`${slotName(selectedSlot())} selected - Preview a part to compare.`);
  // Type to search right after picking a slot. Touch screens skip this so the
  // on-screen keyboard does not cover the part list.
  if(matchMedia('(pointer:fine)').matches)$('part-search').focus({preventScroll:true});});
}
function costText(id){if($('mode').value==='mp')return 'No budget';if(!id)return 'Bundled / empty';const costs=$('mode').value==='bd'?state.catalog.shop.partCosts:state.catalog.prices;return Number.isFinite(costs[id])?fmt(costs[id],0)+($('mode').value==='bd'?' mod cost':' quoted'):'Price unavailable';}
function renderParts(){
 const slot=selectedSlot();if(!slot){$('parts-list').innerHTML='<p class="helper">No configurable sockets for this weapon.</p>';return;}
 $('slot-title').textContent=slotName(slot);const hidden=$('mode').value==='bd'?state.catalog.shop.hiddenItemIds:[];
 const ids=['',...new Set(slot.options.filter(id=>!hidden.includes(id)))],query=$('part-search').value.trim().toLowerCase();
 const costs=$('mode').value==='bd'?state.catalog.shop.partCosts:state.catalog.prices;
 const tiers={'红':5,'橙':5,'金':5,'紫':4,'蓝':3,'绿':2};
 const tier=id=>tiers[state.model.display?.[id]?.rarityId]??0;
 // The equipped part first, then the default (bundled or none), then the rest.
 const rank=id=>id===equippedId()?2:id===''?1:0;
 const filtered=ids.filter(id=>!query||(id?name(id)+' '+id:'default none').toLowerCase().includes(query)).sort((a,b)=>rank(b)-rank(a)||tier(b)-tier(a)||(costs[a]??Infinity)-(costs[b]??Infinity)||name(a).localeCompare(name(b)));
 $('part-count').textContent=`${filtered.length} / ${ids.length}`;
 const previousScroll=$('parts-list').scrollTop;
 $('parts-list').innerHTML=filtered.map(id=>`<button class="part-card ${id===equippedId()?'equipped':''} ${forbiddenParts.has(id)?'excluded':''} ${id===(state.preview?.id??equippedId())?'selected':''}" data-part="${esc(id)}" aria-pressed="${id===(state.preview?.id??equippedId())}" title="${esc(id?name(id)+' · '+id:'Restore default / remove selection')}">${portrait(id,slotName(slot),slot.socketId)}<span class="part-copy"><span class="part-name">${id?esc(name(id)):slot.defaultItemId?'Default (bundled)':'No attachment'}</span><span class="part-changes" data-part-changes="${esc(id)}">Comparing stats...</span><small><span>${esc(costText(id))}</span>${id===equippedId()?'<b>EQUIPPED</b>':''}</small></span></button>`).join('')||'<p class="helper">No matching attachments.</p>';
 hidePartTooltip();
 document.querySelectorAll('[data-part]').forEach(card=>{card.onclick=e=>{if(e.detail<2)previewPart(card.dataset.part);};card.ondblclick=()=>previewPart(card.dataset.part,true);card.onmouseenter=()=>showPartTooltip(card);card.onmouseleave=event=>{if(!partTooltip.contains(event.relatedTarget))partTooltip.scheduleHide();};card.onfocus=()=>requestAnimationFrame(()=>{if(card.isConnected&&document.activeElement===card)showPartTooltip(card);});card.onblur=()=>partTooltip.scheduleHide();});
 updateActions();refreshPartComparisons();
 $('parts-list').scrollTop=previousScroll;  // After the stat lines are painted: they change the card heights.
}
const comparisonCache=new Map();
const partTooltip=createPopover({id:'part-tooltip',className:'part-tooltip',width:400,placement:'side'});
const comparisonKey=()=>JSON.stringify({...request(),compare_slot:state.slot});
const partNumber=value=>fmt(value,Math.abs(value)>0&&Math.abs(value)<0.001?5:3);
const signedPartNumber=value=>(value>0?'+':'')+partNumber(value);
function currentComparison(){return comparisonCache.get(comparisonKey());}
async function refreshPartComparisons(){
 if(!state.model||!state.slot)return;
 const key=comparisonKey();let entry=comparisonCache.get(key);
 if(!entry){entry={loading:true};comparisonCache.set(key,entry);if(comparisonCache.size>6)comparisonCache.delete(comparisonCache.keys().next().value);
  try{const result=await api('evaluate',{...request(),compare_slot:state.slot});entry.loading=false;entry.before=result.stats.current;entry.items=new Map(result.comparisons.map(row=>[row.itemId,row]));}
  catch(error){entry.loading=false;entry.error=error.message;}
 }
 if(key!==comparisonKey())return;paintPartSummaries(entry);if(partTooltip.open&&partTooltip.anchor?.isConnected)partTooltip.update(partTooltipHtml(partTooltip.anchor,entry));
}
function changesFor(entry,id){const row=entry?.items?.get(id);return row?.available?statChanges(entry.before,row.stats):[];}
function tacticalMarkup(row){
 if(!row?.available)return '';
 const benefits=tacticalBenefits(row?.tactical);if(!benefits.length)return '';
 const caption=row.tactical.included?'When ON · Included in totals · strongest bonus only':'When deployed · Not included in totals';
 return `<span class="tactical-benefits"><span class="tactical-caption">${caption}</span>${benefits.map(b=>`<span class="benefit">${esc(b.label)} ${esc(b.value)}</span>`).join(' ')}</span>`;
}
function paintPartSummaries(entry){
 document.querySelectorAll('[data-part-changes]').forEach(element=>{
  if(entry.loading){element.textContent='Comparing stats...';return;}if(entry.error){element.textContent='Comparison unavailable';return;}
  const row=entry.items?.get(element.dataset.partChanges),changes=changesFor(entry,element.dataset.partChanges);
  if(!row?.available){element.textContent='Not compatible with this build';return;}
  const major=changes.filter(change=>change.path.startsWith('panel.'));
  element.innerHTML=major.length?major.map(change=>`<span class="${change.tone}">${esc(majorStatGroups.find(g=>'panel.'+g.key===change.path)?.title??change.label)} ${signedPartNumber(change.delta)}</span>`).join(' '):`<span class="neutral">${changes.length?'Detailed effects only':'No stat change'}</span>`;
  element.innerHTML+=tacticalMarkup(row);
 });
}
const hidePartTooltip=()=>partTooltip.hide();
function showPartTooltip(card){
 if(state.busy)return;
 card.removeAttribute('title');
 partTooltip.show(card,partTooltipHtml(card,currentComparison()));refreshPartComparisons();
}
function partTooltipHtml(card,entry){
 const id=card.dataset.part,row=entry?.items?.get(id),changes=changesFor(entry,id),title=id?name(id):selectedSlot()?.defaultItemId?'Default (bundled)':'No attachment';
 const body=entry?.error?`<p class="helper">${esc(entry.error)}</p>`:!entry||entry.loading?'<p class="helper">Calculating source-model changes...</p>':!row?.available?`<p class="helper">${esc(row?.reason??'Comparison unavailable')}</p>`:!changes.length?'<p class="helper">No modeled stat changes from the equipped build.</p>':`<table><thead><tr><th>Stat</th><th>Equipped</th><th>This part</th></tr></thead><tbody>${groupStatChanges(changes).map(group=>`<tr class="comparison-group"><th scope="rowgroup">${esc(group.title)}${group.summary?' <small>pts</small>':''}</th>${group.summary?`<td>${partNumber(group.summary.before)}</td><td class="${group.summary.tone}">${partNumber(group.summary.after)} <span class="inline-change">(${signedPartNumber(group.summary.delta)})</span></td>`:'<td></td><td></td>'}</tr>${group.details.map(change=>`<tr class="comparison-detail"><th>${esc(change.label)} <small>${esc(change.unit)}</small></th><td>${partNumber(change.before)}</td><td class="${change.tone}">${partNumber(change.after)} <span class="inline-change">(${signedPartNumber(change.delta)})</span></td></tr>`).join('')}`).join('')}</tbody></table>`;
 return `<div class="tooltip-heading"><strong>${esc(title)}</strong><span>${esc(costText(id))}</span></div><p class="tooltip-context">Compared with equipped build / replacement at default calibration</p>${tacticalMarkup(row)}${body}`;
}
$('parts-list').addEventListener('scroll',hidePartTooltip,{passive:true});
window.addEventListener('resize',hidePartTooltip);document.addEventListener('keydown',event=>{if(event.key==='Escape')hidePartTooltip();});
async function previewPart(id,equipAfter=false){
 cancelLiveCalibration();
 if(state.busy)return;if(id===equippedId()){cancelPreview();return;}
 const serial=++state.previewSerial;state.preview=null;state.previewLoading=true;updateActions();status('Comparing attachment…');
 const r=structuredClone(equippedRequest()),path=state.slot;r.config=r.config.filter(x=>x.slotPath!==path&&!x.slotPath.startsWith(path+'/'));if(id)r.config.push({slotPath:path,itemId:id});
 for(const key of Object.keys(r.tunes))if(key===path||key.startsWith(path+'/'))delete r.tunes[key];
 try{const model=await api('evaluate',r);if(serial!==state.previewSerial)return;
  if(id&&!model.build.mounted.some(m=>m.slotPath===path&&m.itemId===id))throw Error('This attachment cannot mount with the current parent or coupled selections.');
  state.preview={id,model};state.previewLoading=false;renderParts();renderTuning();renderStats();drawGraph();status('PREVIEW · '+(id?name(id):'Default')+' · Equip to apply.');
  if(equipAfter)equipPreview();
 }catch(error){if(serial!==state.previewSerial)return;state.previewLoading=false;updateActions();status(error.message,true);}
}
function cancelPreview(){clearPreview();renderParts();renderTuning();renderStats();drawGraph();updateActions();status('Equipped build restored.');}
function equipPreview(){cancelLiveCalibration();if(!state.preview||state.previewLoading)return;const model=state.preview.model;clearPreview();adopt(model);$('parts-list').scrollTop=0;status('Attachment equipped · Stats and calibration updated.');}
function updateActions(){
 const keep=$('keep-slot'),locked=state.locks.has(state.slot);
 const itemId=state.preview?.id??equippedId();
 const forbid=$('forbid-part'),clearForbidden=$('clear-forbidden-parts');
 const forbidden=forbiddenParts.has(itemId);
 forbid.hidden=!itemId;
 forbid.disabled=state.busy||state.previewLoading;
 forbid.setAttribute('aria-pressed',String(forbidden));
 forbid.textContent=forbidden?'Allow in optimizer':'Exclude from optimization';
 document.querySelectorAll('#parts-list [data-part]').forEach(card=>card.classList.toggle('excluded',forbiddenParts.has(card.dataset.part)));
 clearForbidden.hidden=!forbiddenParts.size;
 clearForbidden.disabled=state.busy;
 clearForbidden.textContent=`Clear exclusions (${forbiddenParts.size})`;
 clearForbidden.title=[...forbiddenParts].map(name).join(', ');
 keep.disabled=state.busy||!selectedSlot();
 keep.setAttribute('aria-pressed',String(locked));
 keep.textContent=locked?'Allow optimizer to change this slot':'Keep this slot as-is';
 const part=mounted(state.slot),allLocked=state.config.length>0&&state.config.every(x=>state.locks.has(x.slotPath));$('lock').disabled=state.busy||!state.config.length;$('lock').setAttribute('aria-pressed',String(allLocked));$('lock').textContent=allLocked?'Release all kept':'Keep all equipped';
 $('generate').disabled=state.busy||!validWeightSelection()||!detailedLimits.valid();
 $('equip').hidden=!state.preview&&!state.previewLoading;$('equip').disabled=state.busy||state.previewLoading||!state.preview;$('equip').textContent=state.previewLoading?'Comparing…':'Equip attachment';$('cancel-preview').hidden=!state.preview&&!state.previewLoading;
 $('selection-info').textContent=state.preview?(state.preview.id?name(state.preview.id):'Restore default')+' · '+costText(state.preview.id):part?.source==='equipped'?name(part.itemId):'Default / empty slot. Select a part to compare.';
 $('kept-count').textContent=`${plural(state.locks.size,'slot')} kept`;
 const timing=state.model?.fire_timing_parts??[];
 $('fire-timing-help').textContent=timing.length?`Also covers fire modes and firing schedules. Parts in kept slots stay. On this weapon: ${timing.map(name).join(', ')}.`:'No part changes the fire rate of this weapon.';
 const lasers=state.model?.laser_parts??[];
 $('lasers-help').textContent=lasers.length?`Lasers give tactical aiming. Parts in kept slots stay. On this weapon: ${lasers.map(name).join(', ')}.`:'This weapon takes no laser.';
 $('excluded-count').textContent=`${plural(forbiddenParts.size,'part')} excluded`;
 $('excluded-count').title=[...forbiddenParts].map(name).join(', ');
 updateKeepReminder();
 $('clear-optimizer-constraints').hidden=!state.locks.size&&!forbiddenParts.size;
 $('clear-optimizer-constraints').disabled=state.busy;
 updateOptimizerSummaries();
}
// Sight and magazine are taste the search cannot know: say above Generate that it will choose them, until they are kept.
function updateKeepReminder(){
 // A riser is a scope-category part too, but not a sight.
 const isSight=id=>state.catalog.slots[id]==='scope'&&!/riser/i.test(state.catalog.names[id]);
 const slots=state.model?.build.slots??[],equipped=slot=>state.config.find(c=>c.slotPath===slot.slotPath)?.itemId;
 const hidden=$('mode').value==='bd'?state.catalog.shop.hiddenItemIds:[];
 const row=(id,{free,offered,kept,chosen,anyway=false})=>{
  const own=offered.find(chosen),slot=own??offered[0],box=$(id),button=box.querySelector('button');
  box.hidden=kept||!slot&&!anyway;
  box.querySelector('.helper').textContent=own?`${name(equipped(own))} is not kept`:free;
  button.hidden=!slot;button.textContent=own?'Keep equipped':'Choose yours';
  button.onclick=()=>{
   if(own){state.locks.add(own.slotPath);refreshLocks();return;}
   const tile=[...document.querySelectorAll('[data-slot]')].find(t=>t.dataset.slot===slot.slotPath);
   // On a phone the tile sits in one of two socket groups.
   document.querySelector(`.slot-groups [data-slot-group=${tile.closest('.top-rail')?'accessories':'core'}]`).click();
   tile.click();status(`Equip your ${id==='sight-reminder'?'sight':'magazine'}, then press “Keep this slot as-is”.`);
  };
  return !box.hidden;
 };
 const sights=slots.filter(s=>s.options.some(o=>isSight(o)&&!hidden.includes(o))).sort((a,b)=>(displaySocket(b)===11)-(displaySocket(a)===11));
 const magazines=slots.filter(s=>sockets[s.socketId]==='Magazine'&&s.options.some(o=>!hidden.includes(o)));
 // Some weapons take a sight only on a part the search may add, so that row shows without a slot too.
 const shown=[row('sight-reminder',{free:'any, or none',offered:sights,anyway:true,chosen:s=>isSight(equipped(s)),
   kept:state.config.some(c=>state.locks.has(c.slotPath)&&isSight(c.itemId))}),
  row('magazine-reminder',{free:'any size',offered:magazines,chosen:equipped,kept:magazines.some(s=>state.locks.has(s.slotPath))})];
 $('keep-reminder').hidden=!shown.some(Boolean);
}
$('exclude-fire-timing').onchange=$('exclude-lasers').onchange=updateOptimizerSummaries;
$('forbid-part').onclick=()=>{
 const itemId=state.preview?.id??equippedId();
 if(!itemId||state.busy||state.previewLoading)return;
 if(forbiddenParts.has(itemId))forbiddenParts.delete(itemId);
 else forbiddenParts.add(itemId);
 updateActions();
 status(`${name(itemId)} ${forbiddenParts.has(itemId)?'excluded from':'allowed in'} optimizer choices.`);
};
$('clear-forbidden-parts').onclick=()=>{forbiddenParts.clear();updateActions();};
function refreshLocks(){renderSlots();updateActions();}
$('keep-slot').onclick=()=>{
 if(state.locks.has(state.slot))state.locks.delete(state.slot);
 else state.locks.add(state.slot);
 refreshLocks();
};
$('lock').onclick=()=>{
 const allLocked=state.config.every(x=>state.locks.has(x.slotPath));
 for(const {slotPath} of state.config)if(allLocked)state.locks.delete(slotPath);else state.locks.add(slotPath);
 refreshLocks();
};
$('clear-optimizer-constraints').onclick=()=>{state.locks.clear();forbiddenParts.clear();refreshLocks();status('Kept slots released and exclusions cleared.');};
$('equip').onclick=equipPreview;$('cancel-preview').onclick=cancelPreview;
$('part-search').oninput=()=>{$('parts-list').scrollTop=0;renderParts();};
// Keyboard flow: Enter previews the top match, Down arrow moves into the list.
$('part-search').onkeydown=event=>{
 const first=$('parts-list').querySelector('[data-part]');if(!first)return;
 if(event.key==='Enter'){event.preventDefault();previewPart(first.dataset.part);}
 else if(event.key==='ArrowDown'){event.preventDefault();first.focus();}
};
let calibrationRevision=0,calibrationPending=null,calibrationRunning=false;
function cancelLiveCalibration(){calibrationRevision++;calibrationPending=null;}
// Placement labels count source notches from neutral; requests retain source coordinates.
function tuningDisplay(t,value){
 if(t.control.sliderType!=='Discrete')return fmt(value,3);
 // Discrete sliders show their step from the neutral position, a plain number like the continuous ones.
 const index=t.values.findIndex(v=>Math.abs(v-value)<1e-6);
 const neutral=t.values.findIndex(v=>Math.abs(v-t.control.range.defaultValue)<1e-6);
 return fmt(index-neutral,3);
}
const tuningNames={'\u539a\u5ea6':'Thickness','\u957f\u5ea6':'Length','\u91cd\u91cf':'Weight','\u4f4d\u7f6e':'Position','\u91cd\u5fc3':'Balance','\u914d\u91cd':'Weight','\u77b3\u8ddd':'Eye Relief','\u7f29\u653e\u500d\u7387':'Zoom','\u6258\u816e\u677f\u5b89\u88c5\u4f4d\u7f6e':'Cheek Pad Placement','托垫安装位置':'Stock Pad Placement','\u5b89\u88c5\u4f4d\u7f6e':'Position'};
const tuningLabel=t=>{const raw=t.control.labels.mainLocId.replace('authoring:','');return tuningNames[raw]??raw;};
// A part's sliders in the order the game lists them.
const controlsAt=(model,path)=>model.controls.filter(control=>control.slotPath===path).reverse();
const atDefault=t=>Math.abs((state.tunes[t.slotPath]?.[t.id]??t.value)-t.control.range.defaultValue)<1e-6;
// The selected slot's equipped part, tuned beside the parts list. A previewed part is tuned after it is equipped.
function renderTuning(){
 const previewing=Boolean(state.preview),controls=controlsAt(previewing?state.preview.model:state.model,state.slot);
 $('calibration').hidden=!controls.length;$('reset-tuning').hidden=previewing;
 if(previewing||!controls.length){$('tuning').innerHTML='<p class="helper">Equip to calibrate.</p>';$('tuning-effects').replaceChildren();return;}
 $('tuning').innerHTML=controls.map(t=>{
  const label=tuningLabel(t),value=state.tunes[t.slotPath]?.[t.id]??t.value,index=t.values.findIndex(v=>Math.abs(v-value)<1e-6);
  return `<label class="tune"><span>${esc(label)}<small>${tuningDisplay(t,t.values[0])} to ${tuningDisplay(t,t.values.at(-1))}</small></span><input type="range" data-tune="${esc(t.id)}" data-tune-slot="${esc(t.slotPath)}" min="0" max="${t.values.length-1}" value="${index}" step="1" aria-label="${esc(name(t.itemId)+' '+label)}"><output>${tuningDisplay(t,value)}</output><button type="button" class="stat-info" data-tune-curve="${esc(t.id)}" aria-label="${esc(label)} response curve" title="${esc(label)} response curve">i</button></label>`;
 }).join('');
 for(const t of controls){
  const input=$('tuning').querySelector(`input[data-tune="${CSS.escape(t.id)}"]`),curve=$('tuning').querySelector(`[data-tune-curve="${CSS.escape(t.id)}"]`);
  curve.onclick=event=>{event.preventDefault();showStatResponse({response_tune:{slot:t.slotPath,id:t.id},title:name(t.itemId)+' '+tuningLabel(t).toLowerCase()});};
  input.oninput=()=>{const value=t.values[Number(input.value)];input.nextElementSibling.textContent=tuningDisplay(t,value);(state.tunes[t.slotPath]??={})[t.id]=value;queueCalibration();};
 }
 renderTuningEffects();
}
function queueCalibration(){
 clearPreview();calibrationRevision++;calibrationPending={revision:calibrationRevision,request:structuredClone(equippedRequest())};status('Updating calibration...');pumpCalibration();
}
$('reset-tuning').onclick=()=>{
 for(const t of controlsAt(state.model,state.slot))(state.tunes[t.slotPath]??={})[t.id]=t.control.range.defaultValue;
 renderTuning();queueCalibration();
};
// What the selected part's tuning changes, against this build with that part at default tuning. The reference does not
// depend on the part's own sliders, so a drag reuses it.
let tuningReference={key:null,current:null};
async function renderTuningEffects(){
 const path=state.slot,controls=controlsAt(state.model,path),box=$('tuning-effects');
 if(state.preview||!controls.length)return;
 if(controls.every(atDefault)){box.textContent='Default tuning. Move a slider to see what it changes.';return;}
 const tunes=structuredClone(state.tunes);delete tunes[path];
 const reference={...equippedRequest(),tunes},key=JSON.stringify(reference);
 if(tuningReference.key!==key){
  tuningReference={key,current:null};box.textContent='Comparing tuning...';
  try{const model=await api('evaluate',reference);if(tuningReference.key!==key)return;tuningReference.current=model.stats.current;}
  catch(error){if(tuningReference.key===key){tuningReference.key=null;box.textContent='Tuning comparison unavailable.';}return;}
  // The slot, preview or sliders may have moved on while it loaded.
  return renderTuningEffects();
 }
 if(!tuningReference.current)return;
 // Held and unstable breath sway, airborne ADS and laser aim are fixed multiples of (or equal to) a stat already listed.
 const derived=/^(stability\.breathLegend\.|handling\.airborneAdsTimeMs|waist\.laserAim)/;
 const changes=statChanges(tuningReference.current,state.model.stats.current).filter(({path})=>!derived.test(path));
 box.innerHTML='<b>Vs default tuning</b> '+(changes.map(({label,unit,delta,tone})=>`<span class="${tone}">${esc(label)} ${signedPartNumber(delta)}${unitSuffix(unit)?' '+esc(unit):''}</span>`).join(' ')||'No stat change');
}
async function pumpCalibration(){
 if(calibrationRunning)return;calibrationRunning=true;
 try{while(calibrationPending){const pending=calibrationPending;calibrationPending=null;
  try{const model=await api('evaluate',pending.request);if(pending.revision!==calibrationRevision)continue;
   // Keep slider nodes and immediate input values intact while the pointer is down.
   state.model=model;state.config=structuredClone(model.build.config);state.tunes=structuredClone(model.tunes);
   renderStats();drawGraph();renderTuningEffects();refreshPartComparisons();status('Calibration updated live.');
  }catch(error){if(pending.revision!==calibrationRevision)continue;state.tunes=structuredClone(state.model.tunes);renderTuning();status(error.message,true);}
 }}finally{calibrationRunning=false;}
}
// One row of a stats card (stat-definitions.js cardSections): its name and shared unit, then captioned values in the
// card's fixed value columns. Changes vs the reference build are coloured; the reference value is on hover.
const unitSuffix=unit=>unit&&unit!=='pts'&&unit!=='units'?unit:'';
const statColumns={recoil:2,handling:3,stability:3,waist:2};
function statSection(section,columns){
 const unit=unitSuffix(section.unit);
 const cells=section.items.map((item,i)=>{
  if(!item)return '';
  // The row's last value may use the free columns to its right, so a long caption is not cut.
  const start=i%columns+1,column=i===section.items.length-1?`${start}/-1`:start;
  const own=section.unit?'':unitSuffix(item.unit);
  return `<div${item.change?` class="${item.change}"`:''} style="grid-column:${column}" title="${esc(`${item.title}: ${fmt(item.value,3)} (default ${fmt(item.baseline,3)})`)}"><dt>${esc(item.label)}</dt><dd>${fmt(item.value,3)}${own?`<small>${esc(own)}</small>`:''}</dd></div>`;
 }).join('')||`<div style="grid-column:1/-1"><dt>${esc(section.note)}</dt></div>`;
 return `<section class="stat-row"><h4>${esc(section.title)}${unit?` <small>${esc(unit)}</small>`:''}</h4><dl>${cells}</dl></section>`;
}
function renderStats(){
 if(!state.model)return;renderSlots();const {base,current}=viewed().stats,eq=state.model.stats.current;
 const imageModel=viewed(),imageWeapon=state.catalog.weapons.find(w=>w.id===imageModel.stats.weaponId);
 updateWeaponImage(imageModel,asset(imageModel.stats.itemId),imageWeapon?.name??imageModel.stats.weaponId);
 $('stats-context').textContent=state.preview?'PREVIEW / DELTAS VS EQUIPPED':state.tab==='optimizer'&&state.solutionPreviewLoading?'LOADING SOLUTION PREVIEW':state.tab==='optimizer'&&state.solutionPreview?'SOLUTION PREVIEW / '+state.solutionPreview.label.toUpperCase()+' / DELTAS VS DEFAULT':'EQUIPPED / DELTAS VS DEFAULT';
 $('stats').innerHTML=majorStatGroups.map(group=>{
  const {title,key}=group,value=current.panel[key],diff=value-(state.preview?eq:base).panel[key];
  const sections=cardSections(group,current,base);
  return `<article class="stat-overview" data-stat="${key}" style="--stat-columns:${statColumns[group.detail]}"><div class="overview-title"><div class="overview-name"><h3>${title}</h3><button class="stat-info" data-response="${group.attribute}" aria-label="${title} response curve" title="${title} response curve">i</button></div><strong>${fmt(value,0)}<span class="delta ${diff<0?'loss':diff>0?'benefit':''}">${diff>0?'+':''}${fmt(diff,0)}</span></strong></div><div class="meter"><i style="width:${Math.max(0,Math.min(100,value))}%"></i></div><div class="stat-rows">${sections.map(section=>statSection(section,statColumns[group.detail])).join('')}</div></article>`;
 }).join('');
 document.querySelectorAll('[data-response]').forEach(button=>button.onclick=()=>showStatResponse({response_stat:button.dataset.response}));
 $('preview-summary').hidden=!state.preview;if(state.preview)$('preview-summary').textContent='Preview only - Equip to apply';
 const ws=current.weaponStats,pellets=ws.pellets>1?`×${ws.pellets}`:'';
 // Damage, fire rate and the rest sit beside the weapon name, with their change against the same reference as the stats pane.
 const reference=(state.preview?eq:base).weaponStats;
 $('weapon-facts').innerHTML=[['damage','Damage',pellets?'pellets':'per shot',1],['fireRateRpm','Fire rate','rpm',0],['muzzleVelocityMps','Velocity','m/s',0],['magazineCapacity','Magazine','rounds',0],['validDamageRangeMeters','Range','m',0]].map(([key,label,unit,digits])=>{
  const diff=ws[key]-reference[key],gain=diff*statDefinition('weaponStats.'+key).better,tone=!(Math.abs(diff)>1e-7)?'':gain>0?'benefit':gain<0?'loss':'neutral';
  const damage=key==='damage';
  return `<div${damage?` title="Damage${pellets?' per pellet':''} ${fmt(ws.damage,1)} · armor damage ${fmt(ws.armorDamage,1)}"`:''}><span>${label}${damage?' <button type="button" class="stat-info" id="damage-curve" aria-label="Damage over distance" title="Damage over distance">i</button>':''}</span><strong>${fmt(ws[key],digits)}${damage?pellets:''} <small>${unit}</small>${tone?` <em class="${tone}">${diff>0?'+':''}${fmt(diff,digits)}</em>`:''}</strong></div>`;
 }).join('');
 $('damage-curve').onclick=()=>showStatResponse({response_damage:true});
}
const recoilChart=createRecoilChart({svg:$('graph'),distanceInput:$('mannequin-distance'),distanceOutput:$('mannequin-distance-value')});
function graphView(show){$('gun-canvas').hidden=show;$('pattern-canvas').hidden=!show;setPressed([$('gun-view')],()=>!show);setPressed([$('pattern-view')],()=>show);if(show)drawGraph();}
$('gun-view').onclick=()=>graphView(false);$('pattern-view').onclick=()=>graphView(true);
function drawGraph(){
 if(!state.model||$('pattern-canvas').hidden)return;
 const key=$('view').value,model=viewed(),previewing=model!==state.model,{base,current}=model.stats;
 $('recoil-reference').textContent='Default';
 $('recoil-current').textContent=previewing?'Preview':'Equipped';
 $('graph').setAttribute('aria-label',previewing?'Default and preview recoil paths':'Default and equipped recoil paths');
 recoilChart.draw({reference:base.recoil[key]??[],current:current.recoil[key]??[]});
}
// Presets share controls, constraints and solution rendering; add display metadata here.
const presetTemplates={
 recoil:{title:'Low Recoil',summary:'The fastest aiming build within 2% of the lowest felt recoil. For the lowest itself, use Custom with Perceived recoil.',defaults:defaultRecoilWeights,labels:{pattern:'Recoil Pattern',kick:'Kick',camera:'Camera Shake'},field:'weights'},
 // The Low Recoil score at its default weights, traded for speed under a limit (tools/all_round.mjs).
 allround:{title:'All-Round',summary:'The best trade of recoil for speed: at least 2.15 m/s while aiming where a build can, then ADS time and ADS movement speed equally, and sprint to fire a little. It gives up 1% more felt recoil only for over 1% more speed, prefers the steadiest of the builds that trade nearly as well (down to 28% of a stock AKM\'s recoil), and never passes 35% of a stock AKM\'s felt recoil. Burst and single fire: at most 55% of the weapon\'s own stock recoil. A weapon that can\'t reach its limit gets the Low Recoil build.',defaults:defaultRecoilWeights,labels:{pattern:'Recoil Pattern',kick:'Kick',camera:'Camera Shake'},field:'weights'},
 // No weights: the priority list (custom-objective.js) is the objective.
 custom:{title:'Custom',defaults:{},labels:{},field:'objective'}
};
const weightSelections=Object.fromEntries(Object.entries(presetTemplates).map(([key,preset])=>[key,{...preset.defaults}]));
const selectedPreset=()=>$('optimizer-preset').value;
const hasInvalidWeightInput=()=>Boolean($('optimizer-weight-sliders').querySelector('input[type="number"]:invalid'));
const weightLimit=$('optimizer-weight-limit');
const validWeightSelection=()=>selectedPreset()==='custom'?customObjective.value().length>0&&!familyConflict(customObjective.value())&&!customObjective.unavailable()
 :!hasInvalidWeightInput()&&Object.values(weightSelections[selectedPreset()]).some(value=>value>0);
function objectiveRequest(r){
 const preset=r.preset??'recoil',template=presetTemplates[preset];
 // Custom has no Coordinate passes: only the two exact searches solve it.
 if(preset==='custom')return {preset,objective:structuredClone(r.objective??[]),...(r.search_method?{search_method:['rust','accelerated'].includes(r.search_method)?'rust':'exact_ordinary_staged'}:{})};
 return {preset,[template.field]:{...(r[template.field]??template.defaults)},
  ...(r.firing?{firing:r.firing}:{}),
  ...(r.search_method?{search_method:['exact_ordinary','exact_ordinary_staged'].includes(r.search_method)?'exact_ordinary_staged':['rust','accelerated'].includes(r.search_method)?'rust':'coordinate_passes',
   ...(r.search_method==='coordinate_passes'?{passes:r.passes}:{})}:{})};
}
const currentObjective=()=>selectedPreset()==='custom'?objectiveRequest({preset:'custom',objective:customObjective.value()})
 :selectedPreset()==='allround'?{...objectiveRequest({preset:'recoil'}),all_round:true}
 :objectiveRequest({preset:selectedPreset(),[presetTemplates[selectedPreset()].field]:weightSelections[selectedPreset()]});
let redistribution;
function editWeight(key,metric,points){
 const weights=weightSelections[key];
 if(!weightLimit.checked){
  weights[metric]=points/100;
  return;
 }
 const peers=Object.keys(weights).filter(name=>name!==metric);
 if(redistribution?.key!==key||redistribution.metric!==metric){
  redistribution={key,metric,shares:peers.map(name=>weights[name])};
 }
 const distributed=distributeWeightPoints(redistribution.shares,100-points);
 for(const [index,name] of peers.entries())weights[name]=distributed[index]/100;
 weights[metric]=points/100;
}
function normalizeWeights(weights){
 const points=distributeWeightPoints(Object.values(weights),100);
 for(const [index,metric] of Object.keys(weights).entries())weights[metric]=points[index]/100;
}
function refreshWeightPreview(){
 hideAccuracyInfo();renderStats();drawGraph();
}
function updateWeightControls(editedInput){
 const key=selectedPreset(),preset=presetTemplates[key],weights=weightSelections[key],sliders=$('optimizer-weight-sliders');
 if(sliders.dataset.preset!==key){
  sliders.dataset.preset=key;
  sliders.innerHTML=Object.entries(preset.labels).map(([metric,label])=>`<div class="optimizer-weight"><label for="optimizer-value-${metric}" id="optimizer-label-${metric}">${label}</label><input id="optimizer-weight-${metric}" data-weight="${metric}" aria-labelledby="optimizer-label-${metric}" type="range" min="0" max="100" step="1"><input id="optimizer-value-${metric}" data-metric="${metric}" type="number" min="0" max="100" step="1" required inputmode="numeric"></div>`).join('');
  for(const input of sliders.querySelectorAll('input'))input.oninput=()=>{
   if(input.validity.valid){
    editWeight(key,input.dataset.metric??input.dataset.weight,input.valueAsNumber);
    refreshWeightPreview();
   }
   updateWeightControls(input);
  };
 }
 for(const [metric,value] of Object.entries(weights)){
  const slider=$(`optimizer-weight-${metric}`),number=$(`optimizer-value-${metric}`),points=Math.round(value*100);
  slider.value=points;slider.disabled=state.busy;
  slider.setAttribute('aria-valuetext',`${Number(points.toFixed(2))} relative weight`);
  if(number!==editedInput)number.value=points;
  number.disabled=state.busy;
 }
 weightLimit.disabled=state.busy;
 $('optimizer-weight-help').textContent=weightLimit.checked
  ?'Weights share 100 points. Zero excludes a metric.'
  :'Weights are independent and scored as shares of their total. Zero excludes a metric.';
 const error=$('optimizer-weight-error');
 error.textContent=key==='custom'?customObjective.unavailable()?`This weapon can't be searched by ${customObjective.unavailable()}. Remove it from the list.`:(customObjective.value().length?`${familyConflict(customObjective.value())}.`:'Add at least one stat to the priority list.'):hasInvalidWeightInput()
  ?'Enter a whole number from 0 to 100 for each weight.'
  :'Set at least one weight above zero.';
 error.hidden=validWeightSelection();
 $('generate').disabled=state.busy||!validWeightSelection()||!detailedLimits.valid();
}
weightLimit.onchange=()=>{
 redistribution=undefined;
 if(weightLimit.checked)Object.values(weightSelections).forEach(normalizeWeights);
 updateWeightControls();refreshWeightPreview();
};
$('reset-optimizer-weights').onclick=()=>{
 redistribution=undefined;
 Object.assign(weightSelections[selectedPreset()],presetTemplates[selectedPreset()].defaults);
 updateWeightControls();refreshWeightPreview();
};
function updatePreset(){
 const preset=presetTemplates[$('optimizer-preset').value],custom=selectedPreset()==='custom';
 $('optimizer-weights').hidden=custom||selectedPreset()==='allround';$('custom-objective').hidden=!custom;
 updateWeightControls();
 syncSearchMethod();
 $('optimizer-panel').dataset.preset=$('optimizer-preset').value;

 const info=$('optimizer-score-info'),explain=()=>showAccuracyInfo(info,currentObjective());
 info.onmouseenter=explain;info.onmouseleave=hideAccuracyInfo;info.onfocus=explain;info.onblur=hideAccuracyInfo;info.onclick=explain;info.onkeydown=e=>{if(e.key==='Escape')hideAccuracyInfo();};
 updateSearchNote();
}
$('optimizer-preset').onchange=()=>{redistribution=undefined;updatePreset();refreshWeightPreview();};
const coordinatePasses=()=>$('optimizer-search-method').value==='coordinate_passes';
const rustSearch=()=>$('optimizer-search-method').value==='rust';
function updateSearchNote(){
 $('optimizer-search-note').textContent=coordinatePasses()
  ?'Coordinate passes: very fast search.'
  :rustSearch()?'Rust (local): exhaustive search by the Rust solver on this computer. Stop keeps the best builds found so far.'
  :'WASM: exhaustive search by the Rust solver in this browser. Stop keeps the best builds found so far.';
}
// One-line summaries shown when a settings group is folded.
const optionText=select=>select.options[select.selectedIndex]?.text??'';
function updateOptimizerSummaries(){
 const list=selectedPreset()==='custom'?customObjective.value().map(({stat})=>customStatLabel(stat)):[];
 $('goal-summary').textContent=[optionText($('optimizer-preset')),...list].join(' · ');
 const minimums=['control','handling','stability','accuracy'].filter(k=>$('minimum-'+k).value!=='').length,limits=$('limit-rows').children.length;
 const budget=$('mode').value==='sol'?[`Budget ${fmt(Number($('budget-0').value),0)}`]:[];
 $('requirements-summary').textContent=[...budget,minimums&&plural(minimums,'minimum'),limits&&plural(limits,'limit'),state.locks.size&&`${state.locks.size} kept`,forbiddenParts.size&&`${forbiddenParts.size} excluded`,$('exclude-fire-timing').checked&&'Fire rate kept',$('exclude-lasers').checked&&'No lasers'].filter(Boolean).join(' · ')||'None';
 const effort=coordinatePasses()?`${$('optimizer-passes').value} passes`:optionText($('solver-time-limit')).replace(/ · .*/,'');
 $('search-summary').textContent=`${optionText($('optimizer-search-method'))} · ${effort}`;
}
function foldSettings(open){for(const id of ['goal-group','requirements-group','search-group'])$(id).open=open;}
$('optimizer-panel').addEventListener('input',updateOptimizerSummaries);
$('optimizer-panel').addEventListener('change',updateOptimizerSummaries);
new MutationObserver(updateOptimizerSummaries).observe($('limit-rows'),{childList:true});
function syncSearchMethod(){
 const select=$('optimizer-search-method');
 const passes=select.querySelector('option[value="coordinate_passes"]');
 passes.disabled=selectedPreset()!=='recoil';
 // Empty: a saved build names Rust (local), which the live site does not have.
 if(!select.value||(passes.disabled&&coordinatePasses()))select.value='exact_ordinary_staged';
 const coordinate=coordinatePasses();
 $('optimizer-time-options').hidden=coordinate;
 $('optimizer-pass-options').hidden=!coordinate;
}
$('optimizer-search-method').onchange=()=>{syncSearchMethod();updateSearchNote();};

$('generate').onclick=async()=>{
 if(state.busy||!state.model)return;
 if($('mode').value==='sol'&&!$('budget-0').validity.valid){status('Enter a budget of 0 or more.',true);$('budget-0').focus();return;}
 const coordinate=coordinatePasses(),rust=rustSearch();
 const timeLimit=Number($('solver-time-limit').value);
 let started=Date.now(),progress,searchProgress=null;
 const progressText=()=>{
  const p=searchProgress,elapsed=Math.floor((Date.now()-started)/1000);
  if(coordinate){
   if(!p)return `Starting coordinate search... ${elapsed}s elapsed.`;
   const stage=p.pass?`pass ${p.pass} of ${p.passes}`:'starting';
   return `${p.direction} / ${stage} / ${elapsed}s elapsed. ${p.evaluated.toLocaleString()} builds scored.`;
  }
  const budget=timeLimit;
  const clock=budget===0?`${elapsed}s elapsed / no time limit`:`${elapsed}s of ${budget}s`;
  if(!p)return `Preparing exact search... ${clock}.`;
  const count=n=>Number(n??0).toLocaleString(),stage=({maximum:'Proving Max',minimum:'Proving Min',balanced:'Proving Balanced',alternates:'Proving Max and alternates',quick:'Speeding up Max'})[p.category]??'Proving';
  // Each phase's incumbent and gap are in its own units: Max and alternates loss, Min price, Balanced merit.
  const unit=({maximum:'loss',minimum:'price',balanced:'merit',alternates:'loss',quick:'loss'})[p.category]??'',digits=p.category==='minimum'?0:4;
  const best=Number.isFinite(p.incumbent)?` Best ${unit} ${fmt(p.incumbent,digits)}${Number.isFinite(p.gap)?`, gap ${fmt(p.gap,digits)}`:''}.`:' No build found yet.';
  return `${stage} / ${clock}.${best} ${count(p.nodes)} nodes${Number.isFinite(p.nodes_per_second)?` (${count(p.nodes_per_second)}/s)`:''}, ${count(p.frontier)} open, ${count(p.active_workers)} threads active.`;
 };
 const run=createGenerateRun((payload,options)=>api('optimize',payload,options));
 // Exact searches stop with every phase's best build so far: Rust (local) and `--dev` through the server,
 // the live site's WebAssembly in the browser.
 if(!coordinate){const runId=crypto.randomUUID();run.runId=runId;run.stop=()=>api.stop(runId);$('cancel-generate').textContent='Stop search';}
 state.searchController=run;
 const feedback=(message,error=false)=>{$('results').innerHTML=`<p class="search-feedback ${error?'error':''}" role="status">${esc(message)}</p>`;};
 // Progress card: headline, a bar, then the detailed counters. Exact ordinary has a
 // hard time budget, so its bar is elapsed / budget; Coordinate passes stop early
 // when a pass finds no improvement, so its bar is indeterminate.
 const showProgress=()=>{
  const p=searchProgress,elapsed=Math.floor((Date.now()-started)/1000);
  const phases={maximum:1,minimum:2,balanced:3},phase=phases[p?.category];
  const headline=coordinate?(p?.pass?`${p.direction} · pass ${p.pass} of ${p.passes}`:'Starting coordinate search')
   :p?.category==='alternates'?'Proving Max and alternates':p?.category==='quick'?'Speeding up Max':(phase?`Phase ${phase} of 3 · ${({1:'Proving Max',2:'Proving Min',3:'Proving Balanced'})[phase]}`:'Preparing exact search');
  const clock=!coordinate&&timeLimit>0?`${elapsed}s of ${timeLimit}s`:`${elapsed}s`;
  const bar=!coordinate&&timeLimit>0?`<progress value="${Math.min(elapsed,timeLimit)}" max="${timeLimit}" aria-label="Search time used"></progress>`:'<progress aria-label="Search in progress"></progress>';
  $('results').innerHTML=`<div class="search-progress" role="status"><div class="search-progress-head"><strong>${esc(headline)}</strong><span>${esc(clock)}</span></div>${bar}<p class="search-feedback">${esc(progressText())}</p></div>`;
 };
 try{
  cancelLiveCalibration();clearPreview();clearResults();setBusy(true);renderStats();drawGraph();
  $('cancel-generate').focus();
  const input={...request(),...currentObjective(),
   ...(coordinate?{search_method:'coordinate_passes',passes:Number($('optimizer-passes').value)}:{
    search_method:rust?'rust':'exact_ordinary_staged',
    time_limit_seconds:timeLimit,
    ...(selectedPreset()==='recoil'?{quick_build:true}:{}),
    ...(run.runId?{run_id:run.runId}:{}),
   }),
   minimum_stats:Object.fromEntries(['control','handling','stability','accuracy'].filter(k=>$('minimum-'+k).value!=='').map(k=>[k,Number($('minimum-'+k).value)])),
  };
  if(detailedLimits.active())input.stat_limits=detailedLimits.values();
  if(input.mode==='sol')input.budget=attachmentBudget(Number($('budget-0').value),state.catalog.weapons.find(w=>w.id===input.weapon_id));
  const costs=input.mode==='bd'?state.catalog.shop.partCosts:state.catalog.prices;
  const {result,request:r}=await run.execute(input,{build:state.model.build,locks:state.locks,forbiddenParts,switchedOffParts:[...$('exclude-fire-timing').checked?state.model.fire_timing_parts:[],...$('exclude-lasers').checked?state.model.laser_parts:[]],costs,name},{
   onSearch(){
    started=Date.now();
    status(coordinate?'Searching attachment and calibration passes...':'Searching attachment combinations, then calibrating...');
    showProgress();
    progress=setInterval(showProgress,1000);
   },
   // A WebAssembly run that fell back to Node has no graceful stop: the button cancels again.
   onProgress(p){searchProgress=p;if(run.stop&&!rust&&p.solver!=='rust'&&!$('cancel-generate').dataset.stopping){run.stop=undefined;$('cancel-generate').textContent='Cancel generation';}showProgress();},
  });
  const match=result.results.find(row=>row.status==='best_found');
  const noMatch=result.solver?.infeasible?'No ordinary build meets all active limits.':'No matching build found within the search budget.';
  if(r.stat_limits){
   const ignored=result.ignored_stat_limits?.length?' Some limits were ignored: this weapon has no firing-kick data.':'';
   updateLimitFeedback((match?'A build meets all active limits.':noMatch)+ignored);
  }
  // Low Recoil's Max is the quick build; the lowest recoil itself is Custom's Perceived recoil (user, 2026-12-26).
  const results=result.results.some(row=>row.label==='Quick')?result.results.filter(row=>row.label!=='Max').map(row=>row.label==='Quick'?{...row,label:'Max'}:row):result.results;
  state.results={...result,results,request:r,elapsed_ms:Date.now()-started};state.resultIndex=0;
  clearInterval(progress);renderResults();foldSettings(false);
  const incomplete=result.solver?.exhausted===false;
  status(r.stat_limits&&!match?noMatch:result.solver?.interrupted?'Search stopped. Each build shows its proof status and gap.':incomplete?'Search incomplete. See each build for its proof status.':
   result.proof_scope?'Search complete. See each build for its proof status.':'Search complete - Best builds found.');
 }catch(error){clearInterval(progress);const cancelled=error.name==='AbortError';feedback(cancelled?'Search cancelled. Your equipped build is unchanged.':error.message,!cancelled);status(cancelled?'Search cancelled.':error.message,!cancelled);}
 finally{clearInterval(progress);const restoreFocus=document.activeElement===$('cancel-generate');state.searchController=null;$('cancel-generate').textContent='Cancel generation';$('cancel-generate').removeAttribute('data-stopping');$('cancel-generate').removeAttribute('aria-disabled');setBusy(false);if(restoreFocus)$('generate').focus();}
};
$('cancel-generate').onclick=()=>{const cancel=$('cancel-generate'),run=state.searchController;if(!run||run.signal.aborted)return;
 // First click on a Rust run: graceful stop (Best found rows). A second click cancels outright.
 if(run.stop&&!cancel.dataset.stopping){cancel.dataset.stopping='1';cancel.textContent='Stopping… (click to cancel)';run.stop().catch(()=>{});return;}
 cancel.textContent='Cancelling…';cancel.setAttribute('aria-disabled','true');run.abort();};

let solutionPreviewSerial=0;
const solutionPreviewCache=new Map();
async function previewSolution(run,row){
 if(!row||row.status!=='best_found'){solutionPreviewSerial++;state.solutionPreview=null;state.solutionPreviewLoading=false;renderStats();drawGraph();return;}
 const payload={weapon_id:run.weapon_id,mode:run.mode,config:row.config,tunes:row.tunes,shot_count:run.request?.shot_count??20,...objectiveRequest(run.request??run)};
 const key=JSON.stringify(payload);
 if(state.solutionPreview?.key===key){state.solutionPreview.label=solutionName(row);renderStats();drawGraph();return;}
 const serial=++solutionPreviewSerial;
 state.solutionPreview=null;state.solutionPreviewLoading=true;renderStats();drawGraph();
 let pending=solutionPreviewCache.get(key);
 if(!pending){pending=api('evaluate',payload);solutionPreviewCache.set(key,pending);}
 try{
  const model=await pending;
  if(serial!==solutionPreviewSerial||state.results!==run)return;
  state.solutionPreview={key,model,label:solutionName(row)};state.solutionPreviewLoading=false;
  if(state.tab==='optimizer'){renderStats();drawGraph();}
 }catch(error){
  solutionPreviewCache.delete(key);
  if(serial!==solutionPreviewSerial||state.results!==run)return;
  state.solutionPreview=null;state.solutionPreviewLoading=false;renderStats();drawGraph();status('Solution preview failed: '+error.message,true);
 }
}
const solutionScore=(run,row)=>run.score_direction==='higher'?row.score:100-row.score;
const solutionName=row=>({'No compromise':'Max','Best price/performance':'Balanced','Cheapest':'Min','best performance':'Max',cheap:'Min',mid:'Balanced',expensive:'Max'}[row.label]??row.label);
function renderedDetailedLimits(row,limits){
 if(!limits||!row.detailedValues)return '';
 const items=Object.entries(limits).map(([id,target])=>{
  const stat=detailedStats[id],actual=formatDetailed(id,row.detailedValues[id]);
  return `<li>${esc(stat.label)} <strong>${esc(actual)}</strong> (${stat.direction==='max'?'&le;':'&ge;'} ${esc(formatDetailed(id,target))})</li>`;
 });
 return `<ul class="detailed-limit-results" aria-label="Sub stat limits met">${items.join('')}</ul>`;
}
function renderResults(){
 hideAccuracyInfo();
 const run=state.results,rows=run.results,row=rows[state.resultIndex];
 const rank={Max:0,'Alternate 1':1,'Alternate 2':2,Balanced:1,Min:2};
 const ordered=rows.map((r,i)=>({r,i})).sort((a,b)=>(rank[solutionName(a.r)]??3)-(rank[solutionName(b.r)]??3));
 const picker=rows.length>1?`<div class="result-picker">${ordered.map(({r,i})=>`<button data-result="${i}" title="${esc(r.category_note??solutionName(r))}" aria-pressed="${state.resultIndex===i}">${esc(solutionName(r))}</button>`).join('')}</div>`:'';
 const stat=(key,label)=>`<section class="solution-panel solution-preview-stat" data-stat="${key}" aria-label="${label}"><div class="solution-cell-title"><span>${label}</span></div><strong>${fmt(row.stats[key])}</strong></section>`;
 const gap=row.proof==='Best found'&&Number.isFinite(row.gap)?` (gap ${({Max:`${fmt(row.gap,4)} loss`,'Alternate 1':`${fmt(row.gap,4)} loss`,'Alternate 2':`${fmt(row.gap,4)} loss`,Min:`${fmt(row.gap,0)} price`})[row.label]??`${fmt(row.gap,4)} merit`})`:'';
 const context=`<p class="solution-context">${esc(name(run.weapon_id))} &middot; ${esc(run.mode.toUpperCase())} &middot; ${esc(solutionName(row))}${row.proof?' &middot; '+esc(row.proof+gap):''}</p>`;
 const solver=run.solver?.name==='rust'?`<details class="search-details"><summary>Search details &middot; ${fmt(run.elapsed_ms/1000,1)} s elapsed</summary><p class="helper" id="rust-result">${run.solver.engine==='wasm'?'WASM':'Rust (local)'} &middot; ${esc((run.solver.stats?.nodes??0).toLocaleString())} nodes &middot; model ${esc(run.solver.stamp?.data_hash??'')} &middot; ${esc(Object.entries(run.solver.labels??{}).map(([label,status])=>`${label} ${status==='certified'?'certified':'Best found'}`).join(', '))}</p></details>`:'';
 const cap=run.pattern_constraint;
 const pattern=cap?`<p class="helper" id="pattern-constraint-result">${cap.pattern_model==='legacy-multiplier-v1'?'Pattern proxy':'Pattern loss'} ${row.status==='best_found'?`${fmt(row.components.pattern)} / `:''}cap ${fmt(cap.maximum)} &middot; reference ${fmt(cap.reference)}</p>`:'';
 // Custom: each priority-list entry's exact value, in list order.
 const custom=run.objective&&row.objective_values?`<p class="helper" id="custom-objective-result">${run.objective.map(({stat},i)=>`${esc(customStatLabel(stat))} ${fmt(row.objective_values[i],3)}`).join(' &middot; ')}</p>`:'';
 // Operations: how an alternate compares with Max, and why there are fewer than two.
 const max=rows.find(r=>r.label==='Max'),weapon=state.catalog.weapons.find(w=>w.id===run.weapon_id);
 const versus=row.differences?.length?`<p class="helper" id="alternate-result">${row.differences[0]} main parts differ from Max &middot; score ${fmt(solutionScore(run,row)-solutionScore(run,max))}</p>`:'';
 const change=row.versus_max;
 const quick=change?`<p class="helper" id="quick-result">Recoil feels ${fmt(100*(change.felt_recoil-1),1)}% stronger than the lowest possible &middot; ADS time ${fmt(change.ads_time[0],0)} &rarr; ${fmt(change.ads_time[1],0)} ms &middot; ADS movement ${fmt(change.ads_speed[0],2)} &rarr; ${fmt(change.ads_speed[1],2)} m/s</p>`:run.quick_note?`<p class="helper" id="quick-note">${esc(run.quick_note)}</p>`:'';
 const round=run.all_round,whose=round?.base==='AKM'?'a stock AKM\'s':'its own stock';
 const allRound=!round?'':`<p class="helper" id="all-round-result">${round.level?`All-Round &middot; felt recoil ${fmt(100*round.felt,1)}% of ${whose} (limit ${fmt(100*round.level,0)}%) &middot; ${round.moveGoal?`moves at least ${fmt(round.moveGoal,2)} m/s while aiming`:`no build that fits moves 2.15 m/s while aiming`}`:`No build that sways little enough gets down to ${fmt(100*round.tried,0)}% of ${whose} recoil, so this is the Low Recoil result.`}</p>`;
 const note=run.alternates_note?`<p class="helper" id="alternates-note">${esc(run.alternates_note)}</p>`:'';
 const total=run.mode==='sol'&&row.cost!==null&&Number.isFinite(weapon?.price);
 const cost=row.cost===null?'Unpriced':fmt(total?row.cost+weapon.price:row.cost,0);
 const split=total?`<small>Weapon ${fmt(weapon.price,0)} + attachments ${fmt(row.cost,0)}</small>`:'';
 $('results').innerHTML=picker+context+allRound+versus+quick+note+pattern+custom+(row.status!=='best_found'?`<article class="result"><h3>${row.status==='unavailable'?'No distinct alternative':row.status==='unresolved'?'Search incomplete':run.stat_limits?'No matching build found':'No feasible build'}</h3><p class="helper">${esc(row.reason)}</p></article>`:`<article class="result compact-solution"><div class="solution-grid solution-preview"><section class="solution-panel solution-preview-top" aria-label="Relative score"><span>Relative score <button type="button" class="optimizer-score-info result-score-info" aria-label="What relative score means" aria-expanded="false">i</button></span><strong>${fmt(solutionScore(run,row))}</strong></section><section class="solution-panel solution-preview-top" aria-label="Build cost"><span>${total?'Total cost':'Cost'}</span><strong>${cost}</strong>${split}</section><div class="solution-stat-row">${stat('control','Control')}${stat('handling','Handling')}${stat('stability','Stability')}${stat('accuracy','Accuracy')}</div></div>${renderedDetailedLimits(row,run.stat_limits)}<div class="solution-actions"><button class="primary" data-apply="${state.resultIndex}">Apply build</button><button class="solution-save" id="save-result-build">Save build</button></div></article>`)+solver;
 document.querySelectorAll('[data-result]').forEach(button=>button.onclick=()=>{state.resultIndex=Number(button.dataset.result);renderResults();});
 const apply=$('results').querySelector('[data-apply]');setGenerateAction(Boolean(apply));
 if(apply)apply.onclick=()=>{
  const changedContext=$('weapon').value!==run.weapon_id||$('mode').value!==run.mode;
  $('weapon').value=run.weapon_id;$('mode').value=run.mode;
  if(changedContext){state.locks.clear();state.slot=null;}
  if(run.request?.shot_count)$('shots').value=run.request.shot_count;
  state.appliedObjective=objectiveRequest(run.request??run);
  state.config=structuredClone(row.config);state.tunes=structuredClone(row.tunes);tab('builder');evaluate();pane('weapon');
 };
 const scoreButton=$('results').querySelector('.result-score-info');
 if(scoreButton){const explain=()=>scoreInfo.show(scoreButton,`<strong>Relative score</strong><p>How much better this build scores than the default build on the objective (${esc(optionText($('optimizer-preset')))}). The default build is 0 and higher is better; a negative score is worse than default. It is not one of the in-game stats.</p>`);
  scoreButton.onmouseenter=explain;scoreButton.onfocus=explain;scoreButton.onclick=explain;scoreButton.onmouseleave=hideAccuracyInfo;scoreButton.onblur=hideAccuracyInfo;}
 if(state.tab==='optimizer')previewSolution(run,row);
 if($('save-result-build'))$('save-result-build').onclick=()=>showSavedBuilds({weapon_id:run.weapon_id,mode:run.mode,config:structuredClone(row.config),tunes:structuredClone(row.tunes),shot_count:run.request?.shot_count??20,locked_slots:run.request?.locked_slots??(run.request?.fixed??[]).map(f=>f.slotPath),...objectiveRequest(run.request??run)},solutionName(row));
}

const scoreInfo=createPopover({id:'optimizer-score-tooltip',className:'solution-info-card',width:300,placement:'above',expands:true});
const hideAccuracyInfo=()=>scoreInfo.hide();
function showAccuracyInfo(button,objective){
 if(objective.preset==='custom'){
  const list=objective.objective.map(({stat,direction})=>`${esc(customStatLabel(stat))} (${direction})`).join(', then ')||'Add at least one stat.';
  scoreInfo.show(button,`<strong>Custom scoring</strong><p>${list}</p><p>Builds rank on the first stat; each next stat breaks exact ties. Relative score is the first stat's improvement over the default build, in percent. Detonation's Min and Balanced need a nonzero default value.</p>`);
  return;
 }
 const template=presetTemplates[objective.all_round?'allround':objective.preset],weights=objective[template.field];
 const total=Object.values(weights).reduce((sum,value)=>sum+value,0);
 const mix=total>0?Object.entries(template.labels).map(([key,label])=>`${label} ${fmt(100*weights[key]/total)}%`).join(' / '):'Set at least one weight above zero.';
 scoreInfo.show(button,`<strong>${template.title}</strong><p>${template.summary}</p><p>${mix}</p>${objective.preset==='recoil'?'<p>Each term is squared against a fixed reference scale (the stock AKM), so cutting a large term earns more than cutting a small one. The pattern includes the aim recovering between shots, and kick fades between shots, so slower fire lowers both. Firing faster than the weapon\'s stock rate makes it count more.</p>':''}<p>Relative score measures weighted improvement over the default build. Higher is better. Handling breaks equal-recoil ties.</p>`);
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.optimizer-score-info'))hideAccuracyInfo();});
window.addEventListener('resize',hideAccuracyInfo);document.addEventListener('scroll',hideAccuracyInfo,true);
function weaponPriceLabel(weapon,mode){
 if(mode==='mp')return '';
 const price=mode==='bd'?weapon.tier?.price:weapon.price;
 const priceText=Number.isFinite(price)?`Weapon price ${fmt(price,0)}`:'Weapon price unavailable';
 if(mode!=='bd')return priceText;
 const cap=weapon.tier?.gunsmithLimit;
 return Number.isFinite(cap)?`${priceText} | Mod budget ${fmt(cap,0)}`:`${priceText} | Mod budget unavailable`;
}
function renderWeapons(){
 const mode=$('mode').value,query=$('weapon-search').value.toLowerCase().trim();
 $('weapon-list').innerHTML=state.catalog.weapons.filter(w=>(w.name+' '+w.id).toLowerCase().includes(query)).map(w=>{
  const price=weaponPriceLabel(w,mode);
  return `<button class="part-card ${w.id===$('weapon').value?'selected':''}" data-weapon="${esc(w.id)}">${portrait(w.baseId??w.id,'GUN',undefined,false)}<span><span class="part-name">${esc(w.name)}</span>${price?`<small>${esc(price)}</small>`:''}</span></button>`;
 }).join('')||'<p class="helper">No matching weapons.</p>';
 document.querySelectorAll('[data-weapon]').forEach(button=>button.onclick=()=>{$('weapon').value=button.dataset.weapon;$('weapon-dialog').close();evaluate({reset:true});});
}
$('choose-weapon').onclick=()=>{$('weapon-search').value='';renderWeapons();openDialog($('weapon-dialog'),'#weapon-search');};$('weapon-search').oninput=renderWeapons;
$('mode').onchange=()=>evaluate({reset:true});$('reset').onclick=()=>evaluate({reset:true});$('shots').onchange=()=>evaluate();$('view').onchange=drawGraph;

const savedBuilds=createSavedBuildStore();
let saveDraft=null;
function showSavedBuilds(build={...equippedRequest(),locked_slots:[...state.locks]},suffix=''){
 saveDraft=structuredClone(build);
 $('save-build-name').value=[name(build.weapon_id),suffix].filter(Boolean).join(' - ');
 $('save-build-context').textContent=`Saving ${name(build.weapon_id)} / ${build.mode.toUpperCase()} / ${build.config.length} selected attachments`;
 $('saved-build-status').textContent='';renderSavedBuilds();openDialog($('saved-builds-dialog'));
}
function renderSavedBuilds(){
 const rows=savedBuilds.list();
 $('saved-build-list').innerHTML=rows.length?rows.map(row=>`<article class="saved-build-row"><div><strong>${esc(row.name)}</strong><small>${row.error?esc(row.error):`${esc(name(row.build.weapon_id))} / ${esc(row.build.mode.toUpperCase())}`}</small></div><div class="saved-build-actions">${row.error?'':`<button data-load-build="${esc(row.id)}">Load</button><button data-replace-build="${esc(row.id)}" title="Replace this saved build with the build shown above">Replace</button>`}<button data-delete-build="${esc(row.id)}">Delete</button></div></article>`).join(''):'<p class="helper">No saved builds yet.</p>';
 $('saved-build-storage').textContent=`Cookie storage: ${fmt(savedBuilds.usage()/1024)} / ${fmt(savedBuilds.capacity/1024)} KB`;
 $('saved-build-list').querySelectorAll('[data-load-build]').forEach(button=>button.onclick=()=>loadSavedBuild(button.dataset.loadBuild));
 $('saved-build-list').querySelectorAll('[data-replace-build]').forEach(button=>button.onclick=()=>{
  try{const old=savedBuilds.read(button.dataset.replaceBuild);savedBuilds.save(saveDraft,old.name,old.id);renderSavedBuilds();$('saved-build-status').textContent=`Updated ${old.name}.`;}catch(error){$('saved-build-status').textContent=error.message;}
 });
 $('saved-build-list').querySelectorAll('[data-delete-build]').forEach(button=>button.onclick=()=>{
  try{savedBuilds.remove(button.dataset.deleteBuild);renderSavedBuilds();$('saved-build-status').textContent='Saved build deleted.';}catch(error){$('saved-build-status').textContent=error.message;}
 });
}
async function loadSavedBuild(id){
 setBusy(true);$('saved-build-status').textContent='Loading saved build...';
 try{const saved=savedBuilds.read(id);await applyBuild(saved.build,'This build no longer matches the catalog. The saved copy was kept.');status(`Loaded ${saved.name}.${savedScoringNote(saved.build)}`);}
 catch(error){$('saved-build-status').textContent=error.message;}finally{setBusy(false);}
}
async function applyBuild(build,mismatch){
  // Builds saved or shared before a seasonal part left the game still load, with legacy attachments allowed.
  if(build.config.some(c=>state.catalog.legacy?.includes(c.itemId)))$('allow-legacy').checked=true;
  const model=await api('evaluate',{...build,...legacyFlag()});
  if(build.config.some(c=>!model.build.mounted.some(m=>m.slotPath===c.slotPath&&m.itemId===c.itemId))||Object.entries(build.tunes).some(([slot,values])=>Object.entries(values).some(([key,value])=>!(Math.abs(model.tunes[slot]?.[key]-value)<1e-6))))throw Error(mismatch);
  $('weapon').value=build.weapon_id;$('mode').value=build.mode;$('shots').value=build.shot_count;
  clearPreview();state.locks.clear();state.slot=null;adopt(model);
  // A Highest Agility save (preset removed 2026-12-21) loads its build only.
  state.appliedObjective=build.preset&&build.preset!=='agility'?objectiveRequest(build):null;
  if(state.appliedObjective){
   const {preset}=state.appliedObjective,field=presetTemplates[preset].field;
   $('optimizer-preset').value=preset;
   if(preset==='custom')customObjective.set(state.appliedObjective.objective);
   $('optimizer-search-method').value=state.appliedObjective.search_method??'exact_ordinary_staged';
   if(build.search_method==='coordinate_passes'&&['6','12','20'].includes(String(build.passes)))$('optimizer-passes').value=String(build.passes);
   syncSearchMethod();
   redistribution=undefined;
   if(preset!=='custom')Object.assign(weightSelections[preset],state.appliedObjective[field]);
   if(weightLimit.checked)normalizeWeights(weightSelections[preset]);
   updatePreset();
   foldSettings(true);
  }
  state.locks=new Set(build.locked_slots.filter(path=>model.build.slots.some(s=>s.slotPath===path)));
  tab('builder');renderSlots();updateActions();pane('weapon');$('saved-builds-dialog').close();
}
$('allow-legacy').onchange=()=>{
 // Turning legacy attachments off removes any mounted legacy part and what hangs under it.
 if(!$('allow-legacy').checked){
  const legacy=new Set(state.catalog.legacy??[]),gone=state.config.filter(c=>legacy.has(c.itemId)).map(c=>c.slotPath);
  const kept=c=>!gone.some(path=>c.slotPath===path||c.slotPath.startsWith(path+'/'));
  state.config=state.config.filter(kept);state.tunes=Object.fromEntries(Object.entries(state.tunes).filter(([slotPath])=>kept({slotPath})));
 }
 evaluate();
};
$('open-import-code').onclick=()=>{$('import-code-status').textContent='';openDialog($('import-code-dialog'));$('import-code').focus();};
$('import-code-form').onsubmit=async event=>{
 event.preventDefault();setBusy(true);$('import-code-status').textContent='Decoding build code...';
 try{
  const {code,label,mode}=parseBuildCode($('import-code').value);
  const decoded=await decodeBuildCode(code,{mapUrl:new URL('./data/deltaforceapi_map.json',location.href)});
  await applyBuild({...decoded,mode:mode??$('mode').value,shot_count:Number($('shots').value)||20,locked_slots:[]},'The Workshop could not mount every part of this build.');
  const modeName=$('mode').selectedOptions[0].textContent;
  $('import-code-dialog').close();$('import-code').value='';
  status(`Imported build code ${code} in ${modeName}.${label&&!mode?` The mode "${label}" was not recognised; the current mode was kept.`:''}`);
 }catch(error){$('import-code-status').textContent=error.message;}finally{setBusy(false);}
};
$('open-saved-builds').onclick=()=>showSavedBuilds();
$('save-build-form').onsubmit=event=>{
 event.preventDefault();
 try{const saved=savedBuilds.save(saveDraft,$('save-build-name').value);renderSavedBuilds();$('saved-build-status').textContent=`Saved ${saved.name}.`;}catch(error){$('saved-build-status').textContent=error.message;}
};
$('export').onclick=()=>{const blob=new Blob([JSON.stringify({request:equippedRequest(),locked_slots:[...state.locks],model:state.model,optimization:state.results},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`delta-${$('weapon').value}-${$('mode').value}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
await prepareImageCache();
try{setBusy(true);state.catalog=await api('catalog');state.catalog.weapons.sort((a,b)=>a.name.localeCompare(b.name));$('weapon').value='18010000001';await evaluate();}catch(error){console.error(error);status('The Workshop could not load. Reload the page to try again.',true);}
$('open-source-notes').onclick=()=>openDialog($('source-notes-dialog'));

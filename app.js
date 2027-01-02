import {attachmentBudget, budgetBar, createGenerateRun, slotState,keptAndExcluded,leastCost,prepareRequest} from './generate-run.mjs?v=32e8e238dc086baa';
import {createClient} from './deployment.js?v=32e8e238dc086baa';
import {createFindBuild} from './find-build.js?v=32e8e238dc086baa';
import {createGunWindow} from './gun-window.js?v=32e8e238dc086baa';
import {imageLoaded,prepareImageCache} from './image-loading.js?v=32e8e238dc086baa';
import {createResults} from './results.js?v=32e8e238dc086baa';
import {createSavedBuildsWindow} from './saved-builds-window.js?v=32e8e238dc086baa';
import {createBuildCode,decodeBuildCode,parseBuildCode} from './build-code.js?v=32e8e238dc086baa';
import {partIcons,slotIcons} from './assets/slot-icons.js?v=32e8e238dc086baa';
import {portraits} from './assets/portraits.js?v=32e8e238dc086baa';
import {statChanges,groupStatChanges,tacticalBenefits} from './part-comparisons.js?v=32e8e238dc086baa';
import {majorStatGroups,cardSections,keySections,statDefinition} from './stat-definitions.js?v=32e8e238dc086baa';
import {createStatResponseView} from './stat-response-view.js?v=32e8e238dc086baa';
import {createRecoilChart} from './recoil-chart.js?v=32e8e238dc086baa';
import {createWeaponImage} from './weapon-layers.js?v=32e8e238dc086baa';
import {defaultRecoilWeights,distributeWeightPoints} from './optimizer_weights.mjs?v=32e8e238dc086baa';
import {detailedStatData,detailedStats,familyConflict} from './detailed-stats.mjs?v=32e8e238dc086baa';
import {answer,asked,findClash,probe,settled,shownBest,shownTop} from './reach.js?v=32e8e238dc086baa';
import {createDetailedLimits,formatDetailed} from './detailed-limits.js?v=32e8e238dc086baa';
import {createCustomObjective,customStatLabel} from './custom-objective.js?v=32e8e238dc086baa';
import {$,esc,setPressed,bindToggleGroup} from './ui/dom.js?v=32e8e238dc086baa';
import {fmt,plural,signed,rateRange} from './ui/format.js?v=32e8e238dc086baa';
import {firstLanguage,gameName,language,languages,locale,matches,setLanguage,t,translatePage} from './ui/i18n.js?v=32e8e238dc086baa';
import {recall,remember} from './ui/store.js?v=32e8e238dc086baa';
import {riserIds,sockets,tuningDisplay,tuningLabel} from './part-labels.js?v=32e8e238dc086baa';
import {initDialogs,openDialog} from './ui/dialog.js?v=32e8e238dc086baa';
import {createPopover} from './ui/popover.js?v=32e8e238dc086baa';
$('language').innerHTML=Object.entries(languages).map(([code,label])=>`<option value="${code}">${label}</option>`).join('');
await setLanguage(firstLanguage(recall('language'),navigator.languages));
translatePage();
$('language').value=language();
initDialogs();
const detailedLimits=createDetailedLimits($('detailed-limits'),()=>{
 $('detailed-limit-status').hidden=!detailedLimits.active();
 syncSearchMethod();updateLimitFeedback();updateActions();
});
const updateWeaponImage=createWeaponImage({canvas:$('gun-assembly'),fallback:$('gun-image'),caption:$('gun-image-caption'),name:id=>name(id)});
const state={catalog:null,model:null,config:[],tunes:{},locks:new Set(),slot:null,preview:null,previewSerial:0,previewLoading:false,busy:false,tab:'optimizer',results:null,resultIndex:0,solutionPreview:null,solutionPreviewLoading:false};
const forbiddenParts=new Set();
const labels={rearGrip:'Pistol grip',barrel:'Barrel',stock:'Stock',magazine:'Magazine',scope:'Optic',muzzle:'Muzzle',foregrip:'Foregrip',functional:'Rail accessory',unique:'Component'};
// Names in the page's language, and in English for searching. Rules use ids, never names.
const englishName=id=>state.catalog?.weapons.find(w=>w.id===id)?.name??state.catalog?.names[id]??id;
const name=id=>{
 const weapon=state.catalog?.weapons.find(w=>w.id===id);
 // A second firing mode of one gun ("FS-12 Shotgun (Pump)") carries the gun's name and its own ending.
 if(weapon?.baseId&&language()!=='en')return gameName(weapon.baseId,englishName(id))+` (${t(/\((.+)\)$/.exec(weapon.name)?.[1]??'')})`;
 return gameName(id,englishName(id));
};
// Under one gun its parts need not repeat its name ("M4A1 Extended Barrel" is "Extended Barrel").
const shortName=id=>{const gun=englishName($('weapon').value).split(' ')[0],full=name(id);return full.startsWith(gun)&&full.length>gun.length+1?full.slice(gun.length).trimStart():full;};
const category=slot=>state.catalog.slots[slot.options[0]??slot.defaultItemId]??'unique';
// The MEO Micro Sight Riser exposes its sight as another Optic socket (11) where
// other risers use Raised sight sockets (41, 50). An optic mounted on an optic is
// a raised sight: show it as socket 41 so it is named and placed like the others.
const displaySocket=slot=>slot.socketId===11&&slot.slotPath.split('/').slice(0,-1).includes('11')?41:slot.socketId;
const slotName=slot=>t(sockets[displaySocket(slot)]??labels[category(slot)]??category(slot));
const modeNames={bd:'Detonation',sol:'Operations',mp:'Warfare'};
const modeName=mode=>t(modeNames[mode]);
const selectedSlot=()=>state.model?.build.slots.find(s=>s.slotPath===state.slot);
const mounted=path=>state.model?.build.mounted.find(m=>m.slotPath===path);
// The resolver names a slot's stock part only while it is mounted; the comparisons find it under another part.
const emptyName=()=>t(selectedSlot()?.defaultItemId??currentComparison()?.stockPart?'Stock part':'No attachment');
const equippedId=()=>mounted(state.slot)?.source==='equipped'?mounted(state.slot).itemId:'';
const request=()=>({weapon_id:$('weapon').value,mode:$('mode').value,config:state.config,tunes:state.tunes,shot_count:Number($('shots').value),...legacyFlag()});
const legacyFlag=()=>$('allow-legacy').checked?{allow_legacy:true}:{};
const equippedRequest=()=>({...request(),...state.appliedObjective});
const viewed=()=>state.preview?.model??(state.tab==='optimizer'?state.solutionPreview?.model:null)??state.model;
const showStatResponse=createStatResponseView({load:r=>api('evaluate',r),getContext:()=>{const model=viewed();return{weapon_id:model.stats.weaponId,weapon_name:name(model.stats.weaponId),mode:model.stats.mode,mode_name:modeName(model.stats.mode),config:model.build.config,tunes:model.tunes,base:model.stats.base,current:model.stats.current};}});
function status(message,error=false){$('status').textContent=message;$('status').title=message;$('status').classList.toggle('error',error);}
const api=createClient();
const {defaultTimeLimit}=api.capabilities;
if(defaultTimeLimit!==undefined)$('solver-time-limit').value=defaultTimeLimit;
// The Rust solver runs only beside the local server; the Pages client has no such capability.
if(api.capabilities.rustSolver){
 $('optimizer-search-method').insertAdjacentHTML('afterbegin','<option value="rust">Rust (local)</option>');
}
const customObjective=createCustomObjective($('custom-objective'),()=>{updateWeightControls();updateOptimizerSummaries();});
function setBusy(value){state.busy=value;document.querySelectorAll('button,input,select').forEach(el=>el.disabled=value);updateSearchButton();$('cancel-generate').disabled=!state.searchController||state.searchController.signal.aborted;document.body.setAttribute('aria-busy',String(value));if(!value){detailedLimits.refreshPicker();updateActions();syncAutoBudget();}}
// One button at the foot of the panel: search, stop, or, over a result, back to the settings.
function updateSearchButton(){
 const searching=Boolean(state.searchController),done=!searching&&Boolean(state.results)&&!$('find-done').hidden;
 $('cancel-generate').hidden=!searching;$('change-settings').hidden=!done;$('generate').hidden=searching||done;
}
function updateLimitFeedback(message){
 $('detailed-limit-status').textContent=message??(detailedLimits.valid()
  ?t('Limits are checked when you search.'):t('Enter 0 or more for each stat limit.'));
}
function setGenerateAction(applicable){$('generate').classList.toggle('primary',!applicable);$('generate').textContent=applicable?t('Search again'):t('Find best build');}
function clearResults(){setGenerateAction(false);foldSettings(true);updateLimitFeedback();updateSearchNote();hideAccuracyInfo();resultPanel.forget();state.results=null;$('results').replaceChildren();}
function clearPreview(){state.previewSerial++;state.preview=null;state.previewLoading=false;$('preview-summary').hidden=true;}
const showPane=bindToggleGroup(document.querySelectorAll('.mobile-nav [data-pane]'),'pane',value=>{document.querySelector('.workspace').dataset.pane=value;});
function pane(value){document.querySelector('.workspace').dataset.pane=value;showPane(value);}
function tab(value){clearPreview();state.tab=value;for(const id of ['builder','optimizer']){$(`${id}-panel`).hidden=id!==value;$(`${id}-tab`).setAttribute('aria-selected',String(id===value));$(`${id}-tab`).tabIndex=id===value?0:-1;}if(state.model){renderTuning();renderStats();drawGraph();updateActions();if(value==='optimizer')findBuild.render();}if(value==='optimizer')pane('parts');}
for(const id of ['builder','optimizer']){$(`${id}-tab`).onclick=()=>tab(id);$(`${id}-tab`).onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'builder':e.key==='End'?'optimizer':id==='builder'?'optimizer':'builder';tab(next);$(`${next}-tab`).focus();}};}
bindToggleGroup(document.querySelectorAll('.slot-groups [data-slot-group]'),'slotGroup',group=>{$('gun-canvas').dataset.slotGroup=group;});
function asset(id){if(partIcons.has(id))return new URL(`./assets/weapon-pictures/icon-${id}.webp`,import.meta.url).href;if(Object.hasOwn(portraits,id)&&portraits[id]===null)return null;const source=state.model?.display?.[id]?.imagePath??portraits[id];return source?new URL(source,'https://dfttk.com/').href:`https://playerhub.df.qq.com/playerhub/60004/object/${encodeURIComponent(id)}.png`;}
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
 // A quick load says nothing, so the page does not flicker.
 const slow=setTimeout(()=>status(t('Loading the build…')),300);
 setBusy(true);status('');
 try{const model=await api('evaluate',equippedRequest());clearTimeout(slow);adopt(model);status('');}
 catch(error){clearTimeout(slow);if(state.model){state.config=structuredClone(state.model.build.config);state.tunes=structuredClone(state.model.tunes);$('mode').value=state.model.stats.mode;$('weapon').value=state.model.stats.weaponId;$('shots').value=state.model.stats.current.recoil.adsTrajectory.length;render();}status(t(error.message),true);}
 finally{setBusy(false);}
}
function adopt(model){
 const old=state.model;
 // Context changes also enter here through saved builds. Invalidate pending
 // solution requests before the new model can render an old workspace preview.
 if(old&&old.stats.weaponId!==model.stats.weaponId){clearPreview();clearResults();for(const {id} of Object.values(minimums))$(id).value='';}
 state.model=model;state.config=structuredClone(model.build.config);state.tunes=structuredClone(model.tunes);
 state.locks=new Set([...state.locks].filter(path=>model.build.slots.some(s=>s.slotPath===path)&&
  (!old||slotState(model.build,path).itemId===slotState(old.build,path).itemId&&slotState(model.build,path).keepDefault===slotState(old.build,path).keepDefault)));
 if(!model.build.slots.some(s=>s.slotPath===state.slot)){state.slot=model.build.slots[0]?.slotPath??null;$('part-search').value='';}
 render();
}
function render(){
 detailedLimits.update(state.model.stats.current,state.model.ignored_stat_ids??[]);
 customObjective.setUnavailable(state.model.ignored_stat_ids??[]);
 const mode=$('mode').value;
 for(const label of document.querySelectorAll('[data-weapon-name]'))label.textContent=name($('weapon').value);
 setPressed(document.querySelectorAll('[data-mode]'),button=>button.dataset.mode===mode);
 $('price-note').hidden=mode!=='sol';
 $('operations-budgets').hidden=mode!=='sol';
 remember('last',{weapon:$('weapon').value,mode});
 findBuild.refresh();renderParts();renderTuning();renderStats();drawGraph();updateActions();updatePreset();
}
// Operations without a price cap: the typed budget waits, greyed out.
const autoBudget=()=>$('mode').value==='sol'&&$('auto-budget').checked;
function syncAutoBudget(){$('budget-0').disabled=state.busy||autoBudget();syncSearchMethod();}
// The budget in the gun bar. While a part or a result is previewed it shows that build's cost.
function renderCap(){
 const mode=$('mode').value,w=state.catalog.weapons.find(w=>w.id===$('weapon').value),m=viewed();
 $('cap').classList.toggle('preview',m!==state.model);
 const limit=w.tier?.gunsmithLimit,price=mode==='bd'?w.tier?.price:w.price;
 const withGun=Number.isFinite(price)?t('{price} with the gun',{price:fmt(m.cost+price,0)}):t('Gun price unavailable');
 $('cap').innerHTML=mode==='mp'?`<span>${t('Budget')}</span><strong>${t('No limit')}</strong>`
  :mode==='bd'?`<span>${t('Mod budget')}</span><strong class="${m.cost>limit?'negative':''}">${fmt(m.cost,0)} / ${fmt(limit,0)}</strong>${budgetBar(m.cost,limit)}<small>${withGun}</small>`
  :`<span>${t('Attachments')}</span><strong>${fmt(m.cost,0)}</strong><small>${withGun}</small>`;
}
function defaultSlotIcon(socketId){
 const index=slotIcons.slots[socketId];if(index===undefined)return `<span class="slot-symbol">${slotIcon(sockets[socketId]??'Component')}</span>`;
 const x=index%slotIcons.columns*100/(slotIcons.columns-1),y=Math.floor(index/slotIcons.columns)*100/(slotIcons.rows-1);
 return `<span class="default-slot-icon" aria-hidden="true" style="--slot-x:${x}%;--slot-y:${y}%;--slot-rows:${slotIcons.rows*100}%"></span>`;
}
// The Optimizer tab shows a previewed result on the workbench: its attachments
// fill the tiles (changed ones marked) until the build is applied or cleared.
const slotOrder=[17,19,20,32,34,35,11,21,41,50,69,40,31,6,2,38,3,10,8,5,44,1,30];
const slotRank=socketId=>slotOrder.includes(socketId)?slotOrder.indexOf(socketId):100+socketId;
const solutionModel=()=>state.tab==='optimizer'?state.solutionPreview?.model??null:null;
function renderSlots(){
 const preview=solutionModel(),model=preview??state.model;
 const shown=path=>model.build.mounted.find(m=>m.slotPath===path);
 const rails={top:[],left:[],right:[],bottom:[]};
 const slots=model.build.slots.map(slot=>({...slot,socketId:displaySocket(slot)})).sort((a,b)=>slotRank(a.socketId)-slotRank(b.socketId)||a.slotPath.localeCompare(b.slotPath));
 const areaFor=slot=>[2,6,77,72,39,4,27,37,46,65].includes(slot.socketId)?'left':[3,38,28,29,67,75].includes(slot.socketId)?'right':[10,8,5,12,44,1,30,53,66,68,43].includes(slot.socketId)?'bottom':'top';
 const topRows={rails:new Map(),patches:new Map(),raised:[],other:[]};
 const railIds=[17,19,20,18],patchIds=[32,34,35,33];
 const raisedIds=[21,41,50,69,40];
 const isRaised=slot=>raisedIds.includes(slot.socketId)||slots.some(parent=>raisedIds.includes(parent.socketId)&&slot.slotPath.startsWith(parent.slotPath+'/'));
 for(const slot of slots){const part=shown(slot.slotPath),explicit=part?.source==='equipped',item=explicit?part.itemId:null;
 const equipped=mounted(slot.slotPath),changed=Boolean(preview)&&(equipped?.source==='equipped'?equipped.itemId:null)!==item;
 const tuned=explicit?controlsAt(model,slot.slotPath):[],values=tuned.map(slider=>[tuningLabel(slider),tuningDisplay(slider,preview?slider.value:state.tunes[slider.slotPath]?.[slider.id]??slider.value)]);
 const html=`<button class="slot-tile ${state.slot===slot.slotPath&&state.tab==='builder'?'active':''} ${explicit?'mounted rarity-'+rarityClass(item):''} ${state.locks.has(slot.slotPath)?'locked':''} ${changed?'changed':''}" data-slot="${esc(slot.slotPath)}" aria-pressed="${state.slot===slot.slotPath&&state.tab==='builder'}" title="${esc([slotName(slot),item?name(item):slot.defaultItemId?t('Stock part'):t('Empty'),...values.map(([label,value])=>`${label} ${value}`)].join(' / '))}">${item?portrait(item,sockets[slot.socketId]??'Component',slot.socketId):defaultSlotIcon(slot.socketId)}<span class="tile-copy"><strong>${esc(slotName(slot))}</strong>${item||slot.defaultItemId?`<small>${esc(item?shortName(item):t('Stock part'))}</small>`:`<small class="add">+ ${esc(t('Add'))}</small>`}${values.length?`<span class="tile-tune">${esc(t('Tuning {values}',{values:values.map(([,value])=>value).join(' / ')}))}</span>`:''}${state.locks.has(slot.slotPath)?`<span class="tile-kept">${esc(t('Kept'))}</span>`:''}</span></button>`;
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
 rails.top=[`<div class="accessory-row" data-accessory-row="patches" style="--accessory-columns:${columns}">${directions.map(i=>cell(topRows.patches,patchIds[i])).join('')}<div class="raised-sights" style="grid-column:span ${extraColumns}" aria-label="${esc(t('Raised sights'))}">${topRows.raised.sort((a,b)=>a.path.localeCompare(b.path,undefined,{numeric:true})).map(item=>item.html).join('')}</div></div>`,
 `<div class="accessory-row" data-accessory-row="rails" style="--accessory-columns:${columns}">${directions.map(i=>cell(topRows.rails,railIds[i])).join('')}${[11,31,14].map(id=>cell(topRows.patches,id)).join('')}${topRows.other.map(html=>`<div class="accessory-cell">${html}</div>`).join('')}</div>`];
 for(const area of Object.keys(rails))$(`slots-${area}`).innerHTML=rails[area].join('');
 $('gun-canvas').classList.toggle('solution-preview',Boolean(preview));
 $('solution-badge').hidden=!preview;
 if(preview)$('solution-badge').textContent=t('Showing {build}. Apply it to equip.',{build:t(state.solutionPreview.label)});
 renderCap();
 // A previewed result can add slots (a riser's sight) the equipped build lacks.
 document.querySelectorAll('[data-slot]').forEach(button=>button.onclick=()=>{clearPreview();if(state.model.build.slots.some(s=>s.slotPath===button.dataset.slot))state.slot=button.dataset.slot;$('part-search').value='';tab('builder');renderSlots();renderParts();renderTuning();renderStats();drawGraph();updateActions();pane('parts');status('');
  // Type to search right after picking a slot. Touch screens skip this so the
  // on-screen keyboard does not cover the part list.
  if(matchMedia('(pointer:fine)').matches)$('part-search').focus({preventScroll:true});});
}
function costText(id){if($('mode').value==='mp'||!id)return '';const costs=$('mode').value==='bd'?state.catalog.shop.partCosts:state.catalog.prices;return Number.isFinite(costs[id])?t($('mode').value==='bd'?'{price} points':'Price {price}',{price:fmt(costs[id],0)}):t('Price unavailable');}
function renderParts(){
 const slot=selectedSlot();if(!slot){$('selection-actions').prepend(partActions);$('parts-list').innerHTML=`<p class="helper">${esc(t('This gun takes no attachments.'))}</p>`;return;}
 $('slot-title').textContent=slotName(slot);const hidden=$('mode').value==='bd'?state.catalog.shop.hiddenItemIds:[];
 const ids=['',...new Set(slot.options.filter(id=>!hidden.includes(id)))],query=$('part-search').value.trim();
 const costs=$('mode').value==='bd'?state.catalog.shop.partCosts:state.catalog.prices;
 const tiers={'红':5,'橙':5,'金':5,'紫':4,'蓝':3,'绿':2};
 const tier=id=>tiers[state.model.display?.[id]?.rarityId]??0;
 // The equipped part first, then the default (bundled or none), then the rest.
 const rank=id=>id===equippedId()?2:id===''?1:0;
 const filtered=ids.filter(id=>!query||(id?matches(query,name(id),englishName(id),id):matches(query,emptyName(),'default none'))).sort((a,b)=>rank(b)-rank(a)||tier(b)-tier(a)||(costs[a]??Infinity)-(costs[b]??Infinity)||name(a).localeCompare(name(b)));
 $('part-count').textContent=`${filtered.length} / ${ids.length}`;
 const previousScroll=$('parts-list').scrollTop,selected=state.preview?.id??equippedId();
 $('parts-list').innerHTML=filtered.map(id=>partCard(id,slot,{label:id?name(id):emptyName(),selected:id===selected,equipped:id===equippedId()})).join('')||`<p class="helper">${esc(t('No matching attachments.'))}</p>`;
 // Keep and Exclude sit under the part they act on.
 const under=[...$('parts-list').children].find(card=>card.dataset.part===selected);
 if(under)under.after(partActions);else $('selection-actions').prepend(partActions);
 hidePartTooltip();
 $('parts-list').querySelectorAll('[data-part]').forEach(card=>{card.onmouseenter=()=>showPartTooltip(card);card.onmouseleave=event=>{if(!partTooltip.contains(event.relatedTarget))partTooltip.scheduleHide();};card.onfocus=()=>requestAnimationFrame(()=>{if(card.isConnected&&document.activeElement===card)showPartTooltip(card);});card.onblur=()=>partTooltip.scheduleHide();});
 updateActions();refreshPartComparisons();
 $('parts-list').scrollTop=previousScroll;  // After the stat lines are painted: they change the card heights.
}
// Keep and Exclude leave the old card for the new one: the list scrolls so the pressed card stays where it is and the cards
// below move down. Near the top there is nothing to scroll back, so the card moves up instead of leaving a gap above the list.
function renderPartsInPlace(id){
 const list=$('parts-list'),top=()=>[...list.children].find(card=>card.dataset.part===id)?.getBoundingClientRect().top;
 const before=top();renderParts();const after=top();
 if(before===undefined||after===undefined)return;
 list.scrollTop+=after-before;
 // Near the bottom, Equip and Cancel shorten the list: bring the pressed card's Keep and Exclude back into view.
 list.scrollTop+=Math.max(0,partActions.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom);
}
const partActions=$('part-actions');
const partCard=(id,slot,{label=name(id),selected=false,equipped=false,changes=`<span class="part-changes" data-part-changes="${esc(id)}">${esc(t('Comparing stats…'))}</span>`}={})=>
 `<button type="button" class="part-card ${equipped?'equipped':''} ${forbiddenParts.has(id)?'excluded':''} ${selected?'selected':''}" data-part="${esc(id)}" aria-pressed="${selected}">${portrait(id,sockets[slot.socketId]??'Component',slot.socketId)}<span class="part-copy"><span class="part-name">${esc(label)}</span>${changes}<small><span>${esc(costText(id))}</span><b class="part-excluded">${esc(t('Excluded'))}</b>${equipped?`<b>${esc(t('Equipped'))}</b>`:''}</small></span></button>`;
// A second press in the same place equips the part pressed first, whatever has moved under the pointer since (Keep, Exclude,
// Cancel). It counts as it goes down: a greyed-out button, or a list redrawn before the release, would give no click.
let lastPress={id:null,at:-Infinity,x:0,y:0},equippedByPress=false;
document.addEventListener('pointerdown',event=>{
 const {id,at,x,y}=lastPress;
 equippedByPress=event.button===0&&performance.now()-at<450&&Math.hypot(event.clientX-x,event.clientY-y)<6;
 if(!equippedByPress)return;
 lastPress.at=-Infinity;
 if(state.preview?.id===id)equipPreview();else previewPart(id,true);
},true);
document.addEventListener('click',event=>{
 if(equippedByPress&&event.detail>0){equippedByPress=false;event.preventDefault();event.stopPropagation();return;}
 const card=event.target.closest('#parts-list [data-part]');if(!card)return;
 lastPress={id:card.dataset.part,at:event.detail>0?performance.now():-Infinity,x:event.clientX,y:event.clientY};
 previewPart(card.dataset.part);
},true);
const comparisonCache=new Map();
const partTooltip=createPopover({id:'part-tooltip',className:'part-tooltip',width:400,placement:'side'});
const comparisonKey=()=>JSON.stringify({...request(),compare_slot:state.slot});
const partNumber=value=>fmt(value,Math.abs(value)>0&&Math.abs(value)<0.001?5:3);
const signedPartNumber=value=>(value>0?'+':'')+partNumber(value);
const facts=[['damage','Damage','per shot',1],['fireRateRpm','Fire rate','rpm',0],['muzzleVelocityMps','Velocity','m/s',0],['magazineCapacity','Magazine','rounds',0],['validDamageRangeMeters','Range','m',0]];
function currentComparison(){return comparisonCache.get(comparisonKey());}
async function refreshPartComparisons(){
 if(!state.model||!state.slot)return;
 const key=comparisonKey();let entry=comparisonCache.get(key);
 if(!entry){entry={loading:true};comparisonCache.set(key,entry);if(comparisonCache.size>6)comparisonCache.delete(comparisonCache.keys().next().value);
  try{
   const slotPath=state.slot,config=without(state.config,slotPath);
   const [emptied,result]=await Promise.all([api('evaluate',{...request(),config,tunes:{}}),api('evaluate',{...request(),compare_slot:slotPath})]);
   entry.stockPart=emptied.build.slots.find(slot=>slot.slotPath===slotPath)?.defaultItemId;entry.loading=false;entry.before=result.stats.current;entry.items=new Map(result.comparisons.map(row=>[row.itemId,row]));
  }catch(error){entry.loading=false;entry.error=error.message;}
 }
 if(key!==comparisonKey())return;paintPartSummaries(entry);if(partTooltip.open&&partTooltip.anchor?.isConnected)partTooltip.update(partTooltipHtml(partTooltip.anchor,entry));
}
function changesFor(entry,id){const row=entry?.items?.get(id);return row?.available?statChanges(entry.before,row.stats):[];}
function tacticalMarkup(row){
 if(!row?.available)return '';
 const benefits=tacticalBenefits(row?.tactical);if(!benefits.length)return '';
 const caption=t(row.tactical.included?'When on. Counted in the totals, strongest bonus only.':'When deployed. Not counted in the totals.');
 return `<span class="tactical-benefits"><span class="tactical-caption">${caption}</span>${benefits.map(b=>`<span class="benefit">${esc(t(b.label))} ${esc(b.value.replace(/ pts$/,''))}</span>`).join(' ')}</span>`;
}
// What a part changes on the card: the gun's own numbers first, then the four totals.
function summaryMarkup(entry,id){
 if(!entry||entry.loading)return esc(t('Comparing stats…'));if(entry.error)return esc(t('Comparison unavailable'));
 const row=entry.items.get(id),changes=changesFor(entry,id);
 if(!row?.available)return esc(t('Does not fit this build'));
 const line=(change,label,unit,digits)=>`<span class="${change.tone}">${esc(t(label))} ${digits===undefined?signedPartNumber(change.delta):signed(change.delta,digits)}${unit?' '+esc(t(unit)):''}</span>`;
 const own=facts.flatMap(([key,label,unit,digits])=>changes.filter(change=>change.path==='weaponStats.'+key&&Math.abs(change.delta)>=(digits?.05:.5)).map(change=>line(change,label,key==='damage'?'':unit,digits)));
 const major=changes.filter(change=>change.path.startsWith('panel.')).map(change=>line(change,majorStatGroups.find(g=>'panel.'+g.key===change.path).title));
 const none=`<span class="neutral">${esc(t(changes.length?'Detailed effects only':'No stat change'))}</span>`;
 return (own.length?`<span class="gun-changes">${own.join(' ')}</span>`:'')+(major.join(' ')||(own.length?'':none))+tacticalMarkup(row);
}
function paintPartSummaries(entry){
 const empty=$('parts-list').querySelector('[data-part=""] .part-name');if(empty)empty.textContent=emptyName();
 $('parts-list').querySelectorAll('[data-part-changes]').forEach(element=>{element.innerHTML=summaryMarkup(entry,element.dataset.partChanges);});
}
const hidePartTooltip=()=>partTooltip.hide();
function showPartTooltip(card){
 if(state.busy)return;
 card.removeAttribute('title');
 partTooltip.show(card,partTooltipHtml(card,currentComparison()));refreshPartComparisons();
}
function partTooltipHtml(card,entry){
 const id=card.dataset.part,row=entry?.items?.get(id),changes=changesFor(entry,id),title=id?name(id):emptyName();
 const body=entry?.error?`<p class="helper">${esc(t(entry.error))}</p>`:!entry||entry.loading?`<p class="helper">${esc(t('Comparing stats…'))}</p>`:!row?.available?`<p class="helper">${esc(t('Does not fit this build'))}</p>`:!changes.length?`<p class="helper">${esc(t('No stat change'))}</p>`:`<table><thead><tr><th>${esc(t('Stat'))}</th><th>${esc(t('Equipped'))}</th><th>${esc(t('This part'))}</th></tr></thead><tbody>${groupStatChanges(changes).map(group=>`<tr class="comparison-group"><th scope="rowgroup">${esc(t(group.title))}</th>${group.summary?`<td>${partNumber(group.summary.before)}</td><td class="${group.summary.tone}">${partNumber(group.summary.after)} <span class="inline-change">(${signedPartNumber(group.summary.delta)})</span></td>`:'<td></td><td></td>'}</tr>${group.details.map(change=>`<tr class="comparison-detail"><th>${esc(t(change.label))} <small>${esc(t(change.unit))}</small></th><td>${partNumber(change.before)}</td><td class="${change.tone}">${partNumber(change.after)} <span class="inline-change">(${signedPartNumber(change.delta)})</span></td></tr>`).join('')}`).join('')}</tbody></table>`;
 return `<div class="tooltip-heading"><strong>${esc(title)}</strong><span>${esc(costText(id))}</span></div><p class="tooltip-context">${esc(t('Compared with the equipped build. The new part is at its default tuning.'))}</p>${tacticalMarkup(row)}${body}`;
}
$('parts-list').addEventListener('scroll',hidePartTooltip,{passive:true});
window.addEventListener('resize',hidePartTooltip);document.addEventListener('keydown',event=>{if(event.key==='Escape')hidePartTooltip();});
const without=(config,path)=>config.filter(x=>x.slotPath!==path&&!x.slotPath.startsWith(path+'/'));
async function previewPart(id,equipAfter=false){
 cancelLiveCalibration();
 if(state.busy)return;if(id===equippedId()){cancelPreview(()=>renderPartsInPlace(id));return;}
 const serial=++state.previewSerial;state.preview=null;state.previewLoading=true;updateActions();status(t('Comparing stats…'));
 const r=structuredClone(equippedRequest()),path=state.slot;r.config=without(r.config,path);if(id)r.config.push({slotPath:path,itemId:id});
 for(const key of Object.keys(r.tunes))if(key===path||key.startsWith(path+'/'))delete r.tunes[key];
 try{const model=await api('evaluate',r);if(serial!==state.previewSerial)return;
  if(id&&!model.build.mounted.some(m=>m.slotPath===path&&m.itemId===id))throw Error('This attachment does not fit the current build.');
  state.preview={id,model};state.previewLoading=false;renderPartsInPlace(id);renderTuning();renderStats();drawGraph();status(t('Trying {part}. Press Equip attachment to keep it.',{part:id?name(id):emptyName()}));
  if(equipAfter)equipPreview();
 }catch(error){if(serial!==state.previewSerial)return;state.previewLoading=false;updateActions();status(t(error.message),true);}
}
function cancelPreview(render=renderParts){clearPreview();render();renderTuning();renderStats();drawGraph();updateActions();status('');}
function equipPreview(){cancelLiveCalibration();if(!state.preview||state.previewLoading)return;const model=state.preview.model;clearPreview();adopt(model);$('parts-list').scrollTop=0;status(t('Attachment equipped.'));}
function updateActions(){
 const keep=$('keep-slot'),locked=!state.preview&&state.locks.has(state.slot);  // A part being tried is not kept yet.
 const itemId=state.preview?.id??equippedId();
 const forbid=$('forbid-part'),clearForbidden=$('clear-forbidden-parts');
 const forbidden=forbiddenParts.has(itemId);
 forbid.hidden=!itemId;
 forbid.disabled=state.busy||state.previewLoading;
 forbid.setAttribute('aria-pressed',String(forbidden));
 forbid.textContent=t(forbidden?'Allow again':'Exclude');
 forbid.title=t('Exclude: the search never uses this part.');
 document.querySelectorAll('#parts-list [data-part]').forEach(card=>card.classList.toggle('excluded',forbiddenParts.has(card.dataset.part)));
 clearForbidden.hidden=!forbiddenParts.size;
 clearForbidden.disabled=state.busy;
 clearForbidden.textContent=t('Clear exclusions ({n})',{n:forbiddenParts.size});
 clearForbidden.title=[...forbiddenParts].map(name).join(', ');
 keep.disabled=state.busy||state.previewLoading||!selectedSlot();
 keep.setAttribute('aria-pressed',String(locked));
 keep.textContent=t(locked?'Kept':'Keep this slot');
 keep.title=t('Keep: the search leaves this slot as it is.');
 const part=mounted(state.slot),allLocked=state.config.length>0&&state.config.every(x=>state.locks.has(x.slotPath));$('lock').disabled=state.busy||!state.config.length;$('lock').setAttribute('aria-pressed',String(allLocked));$('lock').textContent=t(allLocked?'Release all kept':'Keep all equipped');
 $('generate').disabled=state.busy||!validWeightSelection()||!detailedLimits.valid();
 $('equip').hidden=!state.preview&&!state.previewLoading;$('equip').disabled=state.busy||state.previewLoading||!state.preview;$('equip').textContent=t(state.previewLoading?'Comparing stats…':'Equip attachment');$('cancel-preview').hidden=!state.preview&&!state.previewLoading;
 const shown=itemId?name(itemId):emptyName();
 $('selection-info').textContent=[shown,costText(itemId)].filter(Boolean).join(' / ');
 $('kept-count').textContent=plural(state.locks.size,'{n} slot kept','{n} slots kept');
 const lasers=state.model?.laser_parts??[],suppressors=state.model?.suppressor_parts??[];
 $('lasers-help').textContent=t('None leaves out lasers, which give tactical aiming. Parts in kept slots stay. On this gun: {parts}.',{parts:lasers.map(name).join(', ')});
 $('suppressor-help').textContent=t('Required: every build has a suppressor or a suppressed barrel. If your other picks rule that out, there is no build. On this gun: {parts}.',{parts:suppressors.map(name).join(', ')});
 $('laser-field').hidden=!lasers.length;$('suppressor-field').hidden=!suppressors.length;
 for(const strip of document.querySelectorAll('[data-rule]'))setPressed(strip.children,button=>Boolean(button.dataset.on)===$(strip.dataset.rule).checked);
 $('excluded-count').textContent=plural(forbiddenParts.size,'{n} part excluded','{n} parts excluded');
 $('excluded-count').title=[...forbiddenParts].map(name).join(', ');
 $('clear-optimizer-constraints').hidden=!state.locks.size&&!forbiddenParts.size;
 $('clear-optimizer-constraints').disabled=state.busy;
 updateOptimizerSummaries();
}
// A part both kept and excluded stops every search: say so where either was pressed and above the search button, with the ways out.
function showConflict(){
 const picked=findBuild.keeps(),rows=keptAndExcluded(state.config,state.model.build,new Set([...state.locks,...picked]),forbiddenParts);
 const say=(id,text)=>{const html=text&&`<p><strong>${esc(text)}</strong></p>`,box=$(id);box.hidden=!html;if(box.dataset.shown!==html)box.innerHTML=box.dataset.shown=html;};
 say('budget-conflict',overBudget());say('size-conflict',findBuild.sizeClash());
 for(const box of document.querySelectorAll('[data-conflict]')){
  const html=rows.map(({slotPath,itemId})=>`<p><strong>${esc(t('{part} is both kept and excluded.',{part:name(itemId)}))}</strong></p><div class="action-row">${picked.includes(slotPath)?'':`<button type="button" data-release="${esc(slotPath)}">${esc(t('Stop keeping it'))}</button>`}<button type="button" data-allow="${esc(itemId)}">${esc(t('Allow again'))}</button></div>`).join('');
  box.hidden=!html;
  if(box.dataset.shown!==html)box.innerHTML=box.dataset.shown=html; // unchanged buttons stay, or a press on one would be lost
 }
}
// The kept parts and must-haves alone cost more than the budget: said before a search that could only fail.
function overBudget(){
 if(autoBudget())return '';
 const mode=$('mode').value,gun=state.catalog.weapons.find(w=>w.id===$('weapon').value);
 const budget=mode==='sol'?Number($('budget-0').value):mode==='bd'?gun.tier?.gunsmithLimit:NaN,price=mode==='sol'?gun.price:0;
 if(!Number.isFinite(budget)||!Number.isFinite(price))return '';
 let rules;try{rules=findBuild.rules();}catch{return '';} // a pick that contradicts a kept part has its own message
 const parts=leastCost(state.config,state.model.build,new Set([...state.locks,...rules.keep]),{costs:mode==='bd'?state.catalog.shop.partCosts:state.catalog.prices,
  needs:[rules.one_of,suppressedOnly()&&state.model.suppressor_parts].filter(Boolean),forbiddenParts});
 if(!parts||price+parts<=budget)return '';
 const amounts={cost:fmt(price+parts,0),budget:fmt(budget,0)};
 return mode==='sol'?t('The gun and your picks cost at least {cost}. Your budget is {budget}.',amounts):t('Your picks cost at least {cost}. The mod budget is {budget}.',amounts);
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-release],[data-allow]');if(!button||state.busy)return;
 const {release,allow}=button.dataset;
 if(allow)forbiddenParts.delete(allow);
 else for(const path of [...state.locks])if(release===path||release.startsWith(path+'/'))state.locks.delete(path);
 refreshLocks();findBuild.render();
});
for(const strip of document.querySelectorAll('[data-rule]'))strip.onclick=event=>{
 const button=event.target.closest('[data-on]');if(!button)return;
 $(strip.dataset.rule).checked=Boolean(button.dataset.on);updateActions();
};
// The must-haves (find-build.js) act on the same build as Edit by hand.
const findBuild=createFindBuild({
 evaluate:request=>api('evaluate',request),
 context:()=>{const base={weapon_id:$('weapon').value,mode:$('mode').value,...legacyFlag()};
  return {...base,key:JSON.stringify(base),hidden:base.mode==='bd'?state.catalog.shop.hiddenItemIds:[],category:id=>state.catalog.slots[id]};},
 build:()=>({config:state.config,slots:state.model.build.slots,locks:state.locks,rates:state.model.fire_rates,fireParts:state.model.fire_timing_parts}),
 names:{short:shortName,full:name,english:englishName},
 slotName,
 sights:()=>Object.keys(state.catalog.slots).filter(id=>state.catalog.slots[id]==='scope'),
 equip:changeParts,
 async compare(config,slotPath){
  const gone=path=>config.some(row=>path===row.slotPath||path.startsWith(row.slotPath+'/'));
  const query={...request(),config:[...state.config.filter(row=>!gone(row.slotPath)),...config],tunes:{},compare_slot:slotPath};
  const result=await api('evaluate',query);
  return {before:state.model.stats.current,items:new Map(result.comparisons.map(row=>[row.itemId,row]))};
 },
 card:(id,slotPath,entry,selected)=>partCard(id,{socketId:Number(slotPath.split('/').at(-1))},{selected,changes:`<span class="part-changes">${summaryMarkup(entry,id)}</span>`}),
 changed:()=>updateOptimizerSummaries(),
});
/** In one step: empty the `remove` slots, mount the `add` rows, and keep the `keep` slots. `plan` works them out; the page is busy
 * from the press on, so no search can start with the old parts. */
async function changeParts(plan){
 if(state.busy)return;
 cancelLiveCalibration();clearPreview();if(state.results)clearResults();
 setBusy(true);status('');
 try{
  const {remove,add,keep}=await plan();
  const gone=[...remove,...add.map(row=>row.slotPath)],stays=path=>!gone.some(slot=>path===slot||path.startsWith(slot+'/'));
  const next={...structuredClone(equippedRequest()),config:[...state.config.filter(row=>stays(row.slotPath)),...add]};
  next.tunes=Object.fromEntries(Object.entries(next.tunes).filter(([path])=>stays(path)));
  const model=await api('evaluate',next);
  if(add.some(row=>!model.build.mounted.some(m=>m.slotPath===row.slotPath&&m.itemId===row.itemId)))throw Error('This attachment does not fit the current build.');
  for(const path of remove)state.locks.delete(path);
  adopt(model);
  for(const path of keep)state.locks.add(path);
  renderSlots();updateActions();findBuild.render();
 }catch(error){status(t(error.message),true);}
 finally{setBusy(false);}
}
// Asked for only where a suppressor fits, so the switch can stay on across weapons.
const suppressedOnly=()=>$('require-suppressor').checked&&state.model?.suppressor_parts.length>0;
$('forbid-part').onclick=()=>{
 const itemId=state.preview?.id??equippedId();
 if(!itemId||state.busy||state.previewLoading)return;
 if(forbiddenParts.has(itemId))forbiddenParts.delete(itemId);
 else forbiddenParts.add(itemId);
 updateActions();
 status(t(forbiddenParts.has(itemId)?'{part} is excluded from searches.':'{part} is allowed in searches again.',{part:name(itemId)}));
};
$('clear-forbidden-parts').onclick=()=>{forbiddenParts.clear();updateActions();};
function refreshLocks(){renderSlots();updateActions();}
$('keep-slot').onclick=()=>{
 // Keeping a part being tried equips it first.
 if(state.preview){equipPreview();state.locks.add(state.slot);}
 else if(state.locks.has(state.slot))state.locks.delete(state.slot);
 else state.locks.add(state.slot);
 refreshLocks();
};
$('lock').onclick=()=>{
 const allLocked=state.config.every(x=>state.locks.has(x.slotPath));
 for(const {slotPath} of state.config)if(allLocked)state.locks.delete(slotPath);else state.locks.add(slotPath);
 refreshLocks();
};
$('clear-optimizer-constraints').onclick=()=>{state.locks.clear();forbiddenParts.clear();refreshLocks();findBuild.render();status(t('Kept slots released and exclusions cleared.'));};
$('equip').onclick=equipPreview;$('cancel-preview').onclick=()=>cancelPreview();
$('part-search').oninput=()=>{$('parts-list').scrollTop=0;renderParts();};
// Keyboard flow: Enter previews the top match, Down arrow moves into the list.
$('part-search').onkeydown=event=>{
 const first=$('parts-list').querySelector('[data-part]');if(!first)return;
 if(event.key==='Enter'){event.preventDefault();previewPart(first.dataset.part);}
 else if(event.key==='ArrowDown'){event.preventDefault();first.focus();}
};
let calibrationRevision=0,calibrationPending=null,calibrationRunning=false;
function cancelLiveCalibration(){calibrationRevision++;calibrationPending=null;}
// A part's sliders in the order the game lists them.
const controlsAt=(model,path)=>model.controls.filter(control=>control.slotPath===path).reverse();
const atDefault=slider=>Math.abs((state.tunes[slider.slotPath]?.[slider.id]??slider.value)-slider.control.range.defaultValue)<1e-6;
// The selected slot's equipped part, tuned beside the parts list. A previewed part is tuned after it is equipped.
function renderTuning(){
 const previewing=Boolean(state.preview),controls=controlsAt(previewing?state.preview.model:state.model,state.slot);
 // While a part is tried the section gives up only the room of the Equip row: the parts list keeps its height, so no card moves.
 const section=$('calibration'),hold=previewing&&!section.hidden,equipRow=$('equip').parentElement;
 if(!hold)section.style.minHeight='';
 else if(!section.style.minHeight)section.style.minHeight=`${section.offsetHeight-equipRow.offsetHeight-parseFloat(getComputedStyle(equipRow.parentElement).rowGap)}px`;
 section.style.visibility=hold&&!controls.length?'hidden':'';
 section.hidden=!controls.length&&!hold;$('reset-tuning').hidden=previewing;
 if(previewing||!controls.length){$('tuning').innerHTML=`<p class="helper">${esc(t('Equip it to tune it.'))}</p>`;$('tuning-effects').replaceChildren();return;}
 $('tuning').innerHTML=controls.map(c=>{
  const label=tuningLabel(c),value=state.tunes[c.slotPath]?.[c.id]??c.value,index=c.values.findIndex(v=>Math.abs(v-value)<1e-6);
  return `<label class="tune"><span>${esc(label)}<small>${esc(t('{low} to {high}',{low:tuningDisplay(c,c.values[0]),high:tuningDisplay(c,c.values.at(-1))}))}</small></span><input type="range" data-tune="${esc(c.id)}" data-tune-slot="${esc(c.slotPath)}" min="0" max="${c.values.length-1}" value="${index}" step="1" aria-label="${esc(name(c.itemId)+' '+label)}"><output>${tuningDisplay(c,value)}</output>${curveButton(label,`data-tune-curve="${esc(c.id)}"`)}</label>`;
 }).join('');
 for(const c of controls){
  const input=$('tuning').querySelector(`input[data-tune="${CSS.escape(c.id)}"]`),curve=$('tuning').querySelector(`[data-tune-curve="${CSS.escape(c.id)}"]`);
  curve.onclick=event=>{event.preventDefault();showStatResponse({response_tune:{slot:c.slotPath,id:c.id},title:`${name(c.itemId)}: ${tuningLabel(c)}`});};
  input.oninput=()=>{const value=c.values[Number(input.value)];input.nextElementSibling.textContent=tuningDisplay(c,value);(state.tunes[c.slotPath]??={})[c.id]=value;queueCalibration();};
 }
 renderTuningEffects();
}
function queueCalibration(){
 clearPreview();calibrationRevision++;calibrationPending={revision:calibrationRevision,request:structuredClone(equippedRequest())};status(t('Updating the tuning…'));pumpCalibration();
}
$('reset-tuning').onclick=()=>{
 for(const slider of controlsAt(state.model,state.slot))(state.tunes[slider.slotPath]??={})[slider.id]=slider.control.range.defaultValue;
 renderTuning();queueCalibration();
};
// What the selected part's tuning changes, against this build with that part at default tuning. The reference does not
// depend on the part's own sliders, so a drag reuses it. `rows`: every stat a slider changes at either end, listed
// even while unchanged, so the sliders and the parts list stay where they are during a drag.
let tuningReference={key:null,current:null,rows:null};
// Held and unstable breath sway, airborne ADS and laser aim are fixed multiples of (or equal to) a stat already listed.
const derivedStat=/^(stability\.breathLegend\.|handling\.airborneAdsTimeMs|waist\.laserAim)/;
const tuningChanges=(before,after)=>statChanges(before,after).filter(({path})=>!derivedStat.test(path));
async function renderTuningEffects(){
 const path=state.slot,controls=controlsAt(state.model,path),box=$('tuning-effects');
 if(state.preview||!controls.length)return;
 const tunes=structuredClone(state.tunes);delete tunes[path];
 const reference={...equippedRequest(),tunes},key=JSON.stringify(reference);
 if(tuningReference.key!==key){
  tuningReference={key,current:null,rows:null};box.textContent=t('Comparing stats…');
  try{
   const ends=controls.flatMap(c=>[c.values[0],c.values.at(-1)].map(value=>({...reference,tunes:{...tunes,[path]:{[c.id]:value}}})));
   const [{stats:{current}},...models]=await Promise.all([reference,...ends].map(r=>api('evaluate',r)));
   if(tuningReference.key!==key)return;
   const rows=new Map(models.flatMap(model=>tuningChanges(current,model.stats.current)).map(({path,label})=>[path,label]));
   Object.assign(tuningReference,{current,rows});
  }
  catch(error){if(tuningReference.key===key){tuningReference.key=null;box.textContent=t('Comparison unavailable');}return;}
  // The slot, preview or sliders may have moved on while it loaded.
  return renderTuningEffects();
 }
 if(!tuningReference.current)return;
 const changes=new Map(tuningChanges(tuningReference.current,state.model.stats.current).map(change=>[change.path,change]));
 const rows=new Map([...tuningReference.rows,...[...changes].map(([path,{label}])=>[path,label])]);
 const row=([path,label])=>{const change=changes.get(path);return `<span class="${change?.tone??'same'}">${esc(t(label))} <em>${change?`${signedPartNumber(change.delta)}${unitSuffix(change.unit)?' '+esc(t(change.unit)):''}`:'–'}</em></span>`;};
 const title=!rows.size?t('No stat change'):controls.every(atDefault)?t('Default tuning. Move a slider to see what it changes.'):t('Against default tuning');
 box.innerHTML=`<b>${esc(title)}</b> `+[...rows].map(row).join(' ');
}
async function pumpCalibration(){
 if(calibrationRunning)return;calibrationRunning=true;
 try{while(calibrationPending){const pending=calibrationPending;calibrationPending=null;
  try{const model=await api('evaluate',pending.request);if(pending.revision!==calibrationRevision)continue;
   // Keep slider nodes and immediate input values intact while the pointer is down.
   state.model=model;state.config=structuredClone(model.build.config);state.tunes=structuredClone(model.tunes);
   renderStats();drawGraph();renderTuningEffects();refreshPartComparisons();status(t('Tuning updated.'));
  }catch(error){if(pending.revision!==calibrationRevision)continue;state.tunes=structuredClone(state.model.tunes);renderTuning();status(t(error.message),true);}
 }}finally{calibrationRunning=false;}
}
// One row of a stats card (stat-definitions.js cardSections): its name and shared unit, then captioned values in the
// card's fixed value columns. Changes vs the reference build are coloured; the reference value is on hover.
const unitSuffix=unit=>unit&&unit!=='pts'&&unit!=='units'?unit:'';
const statColumns={recoil:2,handling:3,stability:3,waist:2};
const curveButton=(label,data)=>`<button type="button" class="stat-info" ${data} aria-label="${esc(t('{stat} curve',{stat:label}))}" title="${esc(t('{stat} curve',{stat:label}))}">i</button>`;
function statSection(section,columns){
 const unit=t(unitSuffix(section.unit));
 const cells=section.items.map((item,i)=>{
  if(!item)return '';
  // The row's last value may use the free columns to its right, so a long caption is not cut.
  const start=i%columns+1,column=i===section.items.length-1?`${start}/-1`:start;
  const own=section.unit?'':t(unitSuffix(item.unit));
  return `<div${item.change?` class="${item.change}"`:''} style="grid-column:${column}" title="${esc(t('{stat}: {value} (stock {stock})',{stat:t(item.stat)+(unitSuffix(item.unit)?` (${t(item.unit)})`:''),value:fmt(item.value,3),stock:fmt(item.baseline,3)}))}"><dt>${esc(t(item.label))}</dt><dd>${fmt(item.value,3)}${own?`<small>${esc(own)}</small>`:''}</dd></div>`;
 }).join('')||`<div style="grid-column:1/-1"><dt>${esc(t(section.note))}</dt></div>`;
 return `<section class="stat-row ${section.key?'key':''}"><h4>${esc(t(section.title))}${unit?` <small>${esc(unit)}</small>`:''}</h4><dl>${cells}</dl></section>`;
}
function renderStats(){
 if(!state.model)return;renderSlots();const {base,current}=viewed().stats,eq=state.model.stats.current;
 const imageModel=viewed();
 updateWeaponImage(imageModel,asset(imageModel.stats.itemId),name(imageModel.stats.weaponId));
 $('stats-context').textContent=state.preview?t('This part against the equipped build'):state.tab==='optimizer'&&state.solutionPreviewLoading?t('Loading the build…'):state.tab==='optimizer'&&state.solutionPreview?t('{build} against the stock gun',{build:t(state.solutionPreview.label)}):t('Your build against the stock gun');
 $('stats').innerHTML=majorStatGroups.map(group=>{
  const {title,key}=group,value=current.panel[key],diff=value-(state.preview?eq:base).panel[key];
  const sections=keySections(cardSections(group,current,base));
  return `<article class="stat-overview" data-stat="${key}" style="--stat-columns:${statColumns[group.detail]}"><div class="overview-title"><div class="overview-name"><h3>${esc(t(title))}</h3>${curveButton(t(title),`data-response="${group.attribute}"`)}</div><strong>${fmt(value,0)}<span class="delta ${diff<0?'loss':diff>0?'benefit':''}">${diff>0?'+':''}${fmt(diff,0)}</span></strong></div><div class="meter"><i style="width:${Math.max(0,Math.min(100,value))}%"></i></div><div class="stat-rows">${sections.map(section=>statSection(section,statColumns[group.detail])).join('')}</div></article>`;
 }).join('');
 document.querySelectorAll('[data-response]').forEach(button=>button.onclick=()=>showStatResponse({response_stat:button.dataset.response}));
 $('preview-summary').hidden=!state.preview;$('preview-summary').textContent=t('Not equipped yet');
 const ws=current.weaponStats,pellets=ws.pellets>1?`×${ws.pellets}`:'';
 // Damage, fire rate and the rest sit beside the weapon name, with their change against the same reference as the stats pane.
 const reference=(state.preview?eq:base).weaponStats;
 $('weapon-facts').innerHTML=facts.map(([key,label,unit,digits])=>{
  const diff=ws[key]-reference[key],gain=diff*statDefinition('weaponStats.'+key).better,tone=!(Math.abs(diff)>1e-7)?'':gain>0?'benefit':gain<0?'loss':'neutral';
  const damage=key==='damage';
  return `<div${damage?` title="${esc(t(pellets?'Damage per pellet {damage}, armor damage {armor}':'Damage {damage}, armor damage {armor}',{damage:fmt(ws.damage,1),armor:fmt(ws.armorDamage,1)}))}"`:''}><span>${esc(t(label))}${damage?` <button type="button" class="stat-info" id="damage-curve" aria-label="${esc(t('Damage over distance'))}" title="${esc(t('Damage over distance'))}">i</button>`:''}</span><strong>${key==='fireRateRpm'?rateRange(viewed().fire_rates):fmt(ws[key],digits)}${damage?pellets:''} <small>${esc(t(damage&&pellets?'pellets':unit))}</small>${tone?` <em class="${tone}">${diff>0?'+':''}${fmt(diff,digits)}</em>`:''}</strong></div>`;
 }).join('');
 $('damage-curve').onclick=()=>showStatResponse({response_damage:true});
}
const recoilChart=createRecoilChart({svg:$('graph'),distanceInput:$('mannequin-distance'),distanceOutput:$('mannequin-distance-value')});
function graphView(show){$('gun-canvas').hidden=show;$('pattern-canvas').hidden=!show;setPressed([$('gun-view')],()=>!show);setPressed([$('pattern-view')],()=>show);if(show)drawGraph();}
$('gun-view').onclick=()=>graphView(false);$('pattern-view').onclick=()=>graphView(true);
function drawGraph(){
 if(!state.model||$('pattern-canvas').hidden)return;
 const key=$('view').value,model=viewed(),previewing=model!==state.model,{base,current}=model.stats;
 $('recoil-reference').textContent=t('Stock gun');
 $('recoil-current').textContent=t(previewing?'Preview':'Equipped');
 $('graph').setAttribute('aria-label',t(previewing?'Stock and previewed recoil paths':'Stock and equipped recoil paths'));
 recoilChart.draw({reference:base.recoil[key]??[],current:current.recoil[key]??[]});
}
// Presets share controls, constraints and solution rendering; add display metadata here.
const presetTemplates={
 recoil:{title:'Low Recoil',summary:'The fastest aiming build within 2% of the lowest felt recoil. For the lowest itself, use Custom with Perceived recoil.',defaults:defaultRecoilWeights,labels:{pattern:'Recoil Pattern',kick:'Kick',camera:'Camera Shake'},field:'weights'},
 // The Low Recoil score at its default weights, traded for speed under a limit (tools/all_round.mjs).
 allround:{title:'All-Round',summary:'The best trade of recoil for speed: at least 2.15 m/s while aiming where a build can, then ADS time and ADS movement speed equally, and sprint to fire a little. It gives up 1% more felt recoil only for over 1% more speed, prefers the steadiest of the builds that trade nearly as well (down to 30% of a stock AKM\'s recoil), and never passes 38% of a stock AKM\'s felt recoil and never climbs too fast to control. Burst and single fire: at most 55% of the weapon\'s own stock recoil. In Operations, two alternates follow: the best such builds that differ from the better ones in at least 3 main parts. In Detonation, Min is the cheapest build within these limits that is no slower than the stock weapon, and Balanced the best value between Min and Max. Bolt actions, the bow and weapons that can\'t reach the limit get the Low Recoil build.',defaults:defaultRecoilWeights,labels:{pattern:'Recoil Pattern',kick:'Kick',camera:'Camera Shake'},field:'weights'},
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
 return {preset,[template.field]:{...(r[template.field]??template.defaults)},...(r.all_round?{all_round:true}:{}),
  ...(r.firing?{firing:r.firing}:{}),
  ...(r.search_method?{search_method:['exact_ordinary','exact_ordinary_staged'].includes(r.search_method)?'exact_ordinary_staged':['rust','accelerated'].includes(r.search_method)?'rust':'coordinate_passes',
   ...(r.search_method==='coordinate_passes'?{passes:r.passes}:{})}:{})};
}
const currentObjective=()=>selectedPreset()==='custom'?objectiveRequest({preset:'custom',objective:customObjective.value()})
 :selectedPreset()==='allround'?objectiveRequest({preset:'recoil',all_round:true})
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
  sliders.innerHTML=Object.entries(preset.labels).map(([metric,label])=>`<div class="optimizer-weight"><label for="optimizer-value-${metric}" id="optimizer-label-${metric}">${esc(t(label))}</label><input id="optimizer-weight-${metric}" data-weight="${metric}" aria-labelledby="optimizer-label-${metric}" type="range" min="0" max="100" step="1"><input id="optimizer-value-${metric}" data-metric="${metric}" type="number" min="0" max="100" step="1" required inputmode="numeric"></div>`).join('');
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
  slider.setAttribute('aria-valuetext',t('{n} points',{n:fmt(points)}));
  if(number!==editedInput)number.value=points;
  number.disabled=state.busy;
 }
 weightLimit.disabled=state.busy;
 $('optimizer-weight-help').textContent=weightLimit.checked
  ?t('Weights share 100 points. Zero leaves a metric out.')
  :t('Each weight counts as its share of their total. Zero leaves a metric out.');
 const error=$('optimizer-weight-error');
 error.textContent=key==='custom'?customObjective.unavailable()?t("This gun can't be searched by {stat}. Remove it from the list.",{stat:customObjective.unavailable()}):(customObjective.value().length?conflictText(customObjective.value()):t('Add at least one stat to the priority list.')):hasInvalidWeightInput()
  ?t('Enter a whole number from 0 to 100 for each weight.')
  :t('Set at least one weight above zero.');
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
 $('optimizer-panel').dataset.preset=selectedPreset();
 setPressed(document.querySelectorAll('[data-goal]'),button=>button.dataset.goal===selectedPreset());
 const info=$('optimizer-score-info'),explain=()=>showAccuracyInfo(info,currentObjective());
 info.onmouseenter=explain;info.onmouseleave=hideAccuracyInfo;info.onfocus=explain;info.onblur=hideAccuracyInfo;info.onclick=explain;info.onkeydown=e=>{if(e.key==='Escape')hideAccuracyInfo();};
 updateSearchNote();
}
$('optimizer-preset').onchange=()=>{redistribution=undefined;updatePreset();refreshWeightPreview();updateOptimizerSummaries();};
for(const [id,key] of [['mode','mode'],['optimizer-preset','goal']])for(const button of document.querySelectorAll(`[data-${key}]`))button.onclick=()=>{
 if($(id).value===button.dataset[key])return;
 $(id).value=button.dataset[key];$(id).dispatchEvent(new Event('change'));
};
const coordinatePasses=()=>$('optimizer-search-method').value==='coordinate_passes';
const rustSearch=()=>$('optimizer-search-method').value==='rust';
function updateSearchNote(){
 $('optimizer-search-note').textContent=coordinatePasses()
  ?t('Coordinate passes: very fast, but never proves a build is the best.')
  :rustSearch()?t('Rust (local): checks every build on this computer. Stop keeps the best builds found so far.')
  :t('WASM: checks every build in this browser. Stop keeps the best builds found so far.');
}
const optionText=select=>select.options[select.selectedIndex]?.text??'';
const goalName=()=>t(presetTemplates[selectedPreset()].title);
// What the search will do, above the button; what is set under More options, on its closed row; the picks, over the results.
function updateOptimizerSummaries(){
 if(!state.model)return;
 showConflict();
 const points=STAT_MINIMUMS.filter(k=>$('minimum-'+k).value!=='').length,limits=$('limit-rows').children.length;
 $('more-summary').textContent=[points+limits&&plural(points+limits,'{n} stat limit','{n} stat limits'),state.locks.size&&plural(state.locks.size,'{n} slot kept','{n} slots kept'),forbiddenParts.size&&plural(forbiddenParts.size,'{n} part excluded','{n} parts excluded')].filter(Boolean).join(', ');
 const {long,short}=findBuild.says();
 if(suppressedOnly()){long.push(t('Suppressed.'));short.push(t('Suppressed'));}
 if($('exclude-lasers').checked&&state.model.laser_parts.length){long.push(t('No lasers.'));short.push(t('No lasers'));}
 for(const [stat,{unit,says}] of Object.entries(minimums)){
  const typed=typedMinimum(stat);if(typed===undefined)continue;
  const value=`${fmt(typed)} ${t(unit)}`;long.push(says(value));short.push(value);
 }
 refreshTops();
 if(clash&&clashPicks(clash.keys)!==clash.picks)clearClash();
 $('search-says').textContent=long.join(' ');
 const mode=$('mode').value,budget=mode!=='sol'?[]:[autoBudget()?t('Auto budget'):t('Budget {price}',{price:fmt(Number($('budget-0').value),0)})];
 $('find-picks').textContent=[modeName(mode),goalName(),...budget,...short,$('more-summary').textContent].filter(Boolean).join(', ');
}
// The line above the button stays during a search, so Stop takes the place of the button that was pressed.
function foldSettings(open){$('find-settings').hidden=!open;$('find-done').hidden=open;$('search-says').hidden=!open&&Boolean(state.results);updateSearchButton();if(open)findBuild.render();$('optimizer-panel').scrollTop=0;}
new ResizeObserver(([{target}])=>$('optimizer-panel').style.setProperty('--footer',`${target.offsetHeight}px`)).observe(document.querySelector('.opt-footer'));
// Opened by hand, it may reach below the panel: scroll to what it holds.
$('more-options').querySelector('summary').onclick=()=>requestAnimationFrame(()=>{if($('more-options').open)$('more-options').scrollIntoView({block:'nearest'});});
$('change-settings').onclick=()=>{foldSettings(true);$('choose-weapon').focus();};
function conflictText(list){
 const second=list.find((_,i)=>familyConflict(list.slice(0,i+1)));if(!second)return '';
 const first=list.find(entry=>familyConflict([entry,second]));
 return t('{first} and {second} pull against each other: stats of one family improve together.',{first:customStatLabel(first.stat),second:customStatLabel(second.stat)});
}
$('optimizer-panel').addEventListener('input',updateOptimizerSummaries);
$('optimizer-panel').addEventListener('change',updateOptimizerSummaries);
new MutationObserver(updateOptimizerSummaries).observe($('limit-rows'),{childList:true});
function syncSearchMethod(){
 const select=$('optimizer-search-method');
 const passes=select.querySelector('option[value="coordinate_passes"]');
 passes.disabled=selectedPreset()!=='recoil'||autoBudget();
 // Empty: a saved build names Rust (local), which the live site does not have.
 if(!select.value||(passes.disabled&&coordinatePasses()))select.value='exact_ordinary_staged';
 const coordinate=coordinatePasses();
 $('optimizer-time-options').hidden=coordinate;
 $('optimizer-pass-options').hidden=!coordinate;
}
$('auto-budget').addEventListener('change',()=>{syncAutoBudget();updateSearchNote();});
$('optimizer-search-method').onchange=()=>{syncSearchMethod();updateSearchNote();};

// The least velocity and range. An empty field shows, in grey, the highest value a build with the other picks can have; the exact
// solver works it out on a worker of its own, so it never holds up a search.
const minimums={
 velocity:{id:'min-velocity',unit:'m/s',says:value=>t('At least {value} bullet speed.',{value})},
 effectiveRange:{id:'min-range',unit:'m',says:value=>t('At least {value} range.',{value})}};
const tops={}; // stat -> {key: the question, value: its answer, undefined when not proven}
const typedMinimum=stat=>$(minimums[stat].id).valueAsNumber>0?$(minimums[stat].id).valueAsNumber:undefined;
const overTop=stat=>tops[stat]?.value!==undefined&&typedMinimum(stat)>shownTop(tops[stat].value);
let probes,lastProbe=Promise.resolve();
/** Ask the solver for the best `stat` under `request`, after the questions before it. `anyBuild`: only whether a build exists. */
function askProbe(request,stat,direction,anyBuild){
 const next=lastProbe.then(()=>{
  probes??=createClient();
  const run_id=crypto.randomUUID();let stopped=false;
  return probes('optimize',{...probe(request,stat,direction),run_id},{onProgress(p){if(!stopped&&settled(p,anyBuild)){stopped=true;probes.stop(run_id);}}});
 }).then(answer);
 lastProbe=next.catch(()=>{});
 return next;
}
/** The request whose best `stat` is its top: every pick but its own minimum and the limits under More options. */
function topRequest(stat,other){
 const keep=Object.keys(minimums).find(id=>id!==stat);
 const {input,context}=searchInput(new Set([...settingsInUse().filter(key=>/^(limit|minimum):/.test(key)),stat,...other?[]:[keep]]));
 return prepareRequest(input,context);
}
/** What to ask for `stat` now, or nothing while its answer is known. */
function topQuestion(stat){
 const other=Object.keys(minimums).find(id=>id!==stat),withOther=typedMinimum(other)!==undefined&&!overTop(other);
 let request;try{request=topRequest(stat,withOther);}catch{} // a pick that rules itself out has its own message
 const {config,tunes,shot_count,...picks}=request??{},key=JSON.stringify(picks);
 return tops[stat]?.key===key?null:{stat,key,request,withOther};
}
let findingTops=false,topsTimer;
async function findTops(){
 if(findingTops)return;
 findingTops=true;
 try{
  for(let asks;!state.busy&&(asks=Object.keys(minimums).map(topQuestion).find(Boolean));){
   const {stat,key,request,withOther}=asks;let found={};
   if(request)try{
    found=await askProbe(request,stat,'higher');
    // No build even reaches the other minimum: this top is then the one without it.
    if(found.impossible&&withOther)found=await askProbe(topRequest(stat,false),stat,'higher');
   }catch(error){console.warn('No top for',stat,error);}
   // The picks may have changed since: the answer is then to an old question.
   if(topQuestion(stat)?.key===key)tops[stat]={key,value:found.value};
   showMinimums();
  }
 }finally{findingTops=false;showMinimums();}
}
/** Forget the tops that no longer hold, and ask again once the picks have been still for a moment. */
function refreshTops(){
 if(state.busy||!state.model)return;
 const open=Object.keys(minimums).filter(stat=>topQuestion(stat));
 for(const stat of open)delete tops[stat];
 showMinimums();clearTimeout(topsTimer);
 if(open.length){$('minimum-fields').setAttribute('aria-busy','true');topsTimer=setTimeout(findTops,300);}
}
function showMinimums(){
 const ignored=state.model.ignored_stat_ids??[];
 for(const [stat,{id,unit}] of Object.entries(minimums)){
  const field=$(id),note=$(id+'-note'),top=tops[stat]?.value,off=ignored.includes(stat),over=!off&&overTop(stat);
  field.disabled=state.busy||off;
  field.placeholder=off||top===undefined?t('None'):t('up to {n}',{n:fmt(shownTop(top))});
  field.setAttribute('aria-invalid',String(over));
  const text=off?t('This gun has no {data}.',{data:t(detailedStatData(stat))}):over?t('This gun reaches {value} at most with your picks.',{value:`${fmt(shownTop(top))} ${t(unit)}`}):'';
  note.hidden=!text;note.classList.toggle('unavailable',off);
  if(note.textContent!==text)note.textContent=text;
 }
 $('minimum-fields').setAttribute('aria-busy',String(findingTops));
}

const STAT_MINIMUMS=['control','handling','stability','accuracy'];
const NO_CAP=10_000_000; // above every build's price
/** The settings that limit the next search, by key. */
function settingsInUse(){
 const fire=new Set(findBuild.keeps());
 return [
  ...Object.keys(minimums).filter(stat=>typedMinimum(stat)!==undefined),
  ...detailedLimits.active()?Object.keys(detailedLimits.values()).map(id=>'limit:'+id):[],
  ...STAT_MINIMUMS.filter(k=>$('minimum-'+k).value!=='').map(k=>'minimum:'+k),
  $('mode').value==='sol'&&!autoBudget()&&'budget',
  [...state.locks].some(path=>!fire.has(path))&&'kept',
  forbiddenParts.size&&'excluded',
  ...findBuild.inUse(),
  suppressedOnly()&&'suppressor',
  $('exclude-lasers').checked&&state.model.laser_parts.length&&'laser',
 ].filter(Boolean);
}
/** What the page asks for, without goal, method or time: the input and context of `prepareRequest`. `without`: settings to leave out. */
function searchInput(without=new Set()){
 const rules=findBuild.rules(without),fire=new Set(findBuild.keeps()),input=request();
 const limits=Object.entries(detailedLimits.values()).filter(([id])=>!without.has('limit:'+id));
 input.minimum_stats=Object.fromEntries(STAT_MINIMUMS.filter(k=>$('minimum-'+k).value!==''&&!without.has('minimum:'+k)).map(k=>[k,Number($('minimum-'+k).value)]));
 for(const stat in minimums)if(typedMinimum(stat)!==undefined&&!without.has(stat))limits.push([stat,asked(typedMinimum(stat),tops[stat]?.value)]);
 if(limits.length)input.stat_limits=Object.fromEntries(limits);
 if(suppressedOnly()&&!without.has('suppressor'))input.suppressed=true;
 if(rules.one_of)input.one_of=rules.one_of;
 if(input.mode==='sol')input.budget=autoBudget()||without.has('budget')?NO_CAP:attachmentBudget(Number($('budget-0').value),{name:name(input.weapon_id),price:state.catalog.weapons.find(w=>w.id===input.weapon_id).price});
 // A picked fire-rate part's slot is also a kept slot: it goes with the pick.
 const kept=[...state.locks].filter(path=>!without.has(fire.has(path)?'fire':'kept'));
 return {input,context:{build:state.model.build,locks:new Set([...kept,...rules.keep]),forbiddenParts:without.has('excluded')?new Set():forbiddenParts,
  switchedOffParts:[...rules.off,...$('exclude-lasers').checked&&!without.has('laser')?state.model.laser_parts:[]],
  costs:input.mode==='bd'?state.catalog.shop.partCosts:state.catalog.prices,name}};
}

// When a search proves that no build fits: which settings cannot hold together, and what would work.
/** A setting of `settingsInUse`: where it is on the page, and its words. `stat`: one whose best possible value can be named. */
function settingShown(key){
 const [kind,id]=key.split(':'),stat=minimums[key]?key:kind==='limit'&&id;
 if(stat){
  const field=$(minimums[stat]?.id??'limit-'+stat),label=minimums[stat]?t(stat==='velocity'?'Velocity':'Range'):t(detailedStats[stat].label);
  return {field,stat,label,text:`${label} ${formatDetailed(stat,field.valueAsNumber)}`};
 }
 if(kind==='minimum'){const field=$('minimum-'+id);return {field,text:`${t(id[0].toUpperCase()+id.slice(1))} ${fmt(field.valueAsNumber)}`};}
 const sight=$('no-sight').parentElement;
 return {
  budget:{field:$('budget-0'),text:t('Budget {price}',{price:fmt(Number($('budget-0').value),0)})},
  kept:{field:$('kept-count'),text:$('kept-count').textContent},
  excluded:{field:$('excluded-count'),text:$('excluded-count').textContent},
  fire:{field:$('fire-rows'),text:$('fire-rate').textContent},
  size:{field:$('size-options'),text:t('{n} rounds',{n:$('size-options').querySelector('[aria-pressed=true]')?.textContent})},
  sight:{field:sight,text:t('No sight')},
  suppressor:{field:$('suppressor-field').querySelector('.strip'),text:t('Suppressed')},
  laser:{field:$('laser-field').querySelector('.strip'),text:t('No lasers')},
 }[key];
}
/** The picks as they are typed, without the settings left out: one text to see a change by. */
function picksText(without){
 try{
  const {input,context}=searchInput(without),{config,tunes,shot_count,stat_limits={},...rest}=prepareRequest(input,context);
  return JSON.stringify([rest,Object.keys(stat_limits).map(stat=>[stat,minimums[stat]?typedMinimum(stat):stat_limits[stat]])]);
 }catch{return '';}
}
let clash=null; // {keys, picks}: the clashing settings (all of them while that is being worked out) as they were
const clashPicks=keys=>picksText(new Set(settingsInUse().filter(key=>!keys.includes(key))));
function clearClash(){
 if(!clash)return;
 clash=null;$('clash').hidden=true;$('clash').replaceChildren();
 for(const field of document.querySelectorAll('[data-clash]'))delete field.dataset.clash;
}
async function nameClash(){
 clearClash();
 const keys=settingsInUse(),mine=clash={keys,picks:clashPicks(keys)};
 const say=lines=>{$('clash').innerHTML=lines.map((line,i)=>`<p>${i?esc(line):`<strong>${esc(line)}</strong>`}</p>`).join('');$('clash').hidden=false;};
 const ask=(without,stat,direction,anyBuild)=>{
  if(clash!==mine)throw Error('The settings changed');
  const {input,context}=searchInput(without);return askProbe(prepareRequest(input,context),stat,direction,anyBuild);
 };
 say([t('No build meets all your picks. Finding which ones clash…')]);
 try{
  const found=await findClash(keys,async without=>{const {impossible,found}=await ask(without,'velocity','higher',true);return impossible||(found?false:undefined);});
  if(clash!==mine)return;
  if(!found?.length){say([t('No build meets all your limits.')]);return;}
  const lines=[];
  for(const key of found){
   const {stat,label}=settingShown(key);if(!stat)continue;
   const up=detailedStats[stat].direction==='min',{value}=await ask(new Set([key]),stat,up?'higher':'lower');
   // Another clash remains without this setting: no value of it helps.
   if(value===undefined)continue;
   const best=formatDetailed(stat,minimums[stat]?shownTop(value):shownBest(value,up));
   lines.push(up?t('With your other picks, {stat} reaches {value} at most.',{stat:label,value:best}):t('With your other picks, {stat} gets down to {value} at best.',{stat:label,value:best}));
  }
  if(clash!==mine)return;
  Object.assign(mine,{keys:found,picks:clashPicks(found)});
  const shown=found.map(settingShown),limit=state.catalog.weapons.find(w=>w.id===$('weapon').value).tier?.gunsmithLimit;
  if($('mode').value==='bd'&&limit)lines.push(t('The mod budget of {budget} counts too.',{budget:fmt(limit,0)}));
  for(const {field} of shown){field.dataset.clash='';const folded=field.closest('details');if(folded)folded.open=true;}
  const list=new Intl.ListFormat(locale()??'en').format(shown.map(({text})=>text));
  say([shown.length>1?t('{list} clash.',{list}):t('{setting}: no build of this gun does that.',{setting:list}),...lines]);
  shown[0].field.scrollIntoView({block:'nearest'});
 }catch(error){if(clash===mine){say([t('No build meets all your limits.')]);console.warn('No clash named',error);}}
}

$('generate').onclick=async()=>{
 if(state.busy||!state.model)return;
 const over=Object.keys(minimums).find(overTop);if(over){$(minimums[over].id).focus();return;}
 let ruledOut=false;
 if($('mode').value==='sol'&&!autoBudget()&&!$('budget-0').validity.valid){status(t('Enter a budget of 0 or more.'),true);$('budget-0').focus();return;}
 const coordinate=coordinatePasses(),rust=rustSearch();
 const timeLimit=Number($('solver-time-limit').value);
 let started=Date.now(),progress,searchProgress=null;
 const progressText=()=>{
  const p=searchProgress,elapsed=Math.floor((Date.now()-started)/1000);
  if(coordinate){
   return p?t('{n} builds scored.',{n:fmt(p.evaluated,0)}):'';
  }
  if(!p)return '';
  // Each phase's best and gap are in its own units: Max and alternates loss, Min price, Balanced merit.
  const digits=p.category==='minimum'?0:4;
  const best=Number.isFinite(p.incumbent)?t('Best so far {best}, gap {gap}.',{best:fmt(p.incumbent,digits),gap:fmt(p.gap,digits)}):t('No build found yet.');
  return `${best} ${t('{n} branches checked, {open} open.',{n:fmt(Number(p.nodes??0),0),open:fmt(Number(p.frontier??0),0)})}`;
 };
 const run=createGenerateRun((payload,options)=>api('optimize',payload,options));
 // Exact searches stop with every phase's best build so far: Rust (local) and `--dev` through the server,
 // the live site's WebAssembly in the browser.
 if(!coordinate){const runId=crypto.randomUUID();run.runId=runId;run.stop=()=>api.stop(runId);$('cancel-generate').textContent=t('Stop search');}
 state.searchController=run;
 const feedback=(message,error=false)=>{$('results').innerHTML=`<p class="search-feedback ${error?'error':''}" role="status">${esc(message)}</p>`;};
 // Progress card: headline, a bar, then the detailed counters. Exact ordinary has a
 // hard time budget, so its bar is elapsed / budget; Coordinate passes stop early
 // when a pass finds no improvement, so its bar is indeterminate.
 const showProgress=()=>{
  const p=searchProgress,elapsed=Math.floor((Date.now()-started)/1000);
  const phases={maximum:1,minimum:2,balanced:3},phase=phases[p?.category];
  const proving={maximum:'Finding the strongest build',alternates:'Finding the strongest builds',quick:'Making the strongest build faster',minimum:'Finding the cheapest build',balanced:'Finding the best value'}[p?.category];
  const headline=coordinate?(p?.pass?t('Pass {n} of {total}',{n:p.pass,total:p.passes}):t('Starting the search…')):proving?t(proving)+(phase&&($('mode').value==='bd'||autoBudget())?` (${phase}/3)`:''):t('Starting the search…');
  const clock=!coordinate&&timeLimit>0?t('{n} of {total} s',{n:elapsed,total:timeLimit}):`${elapsed} s`;
  const bar=!coordinate&&timeLimit>0?`<progress value="${Math.min(elapsed,timeLimit)}" max="${timeLimit}" aria-label="${esc(t('Search time used'))}"></progress>`:`<progress aria-label="${esc(t('Search in progress'))}"></progress>`;
  $('results').innerHTML=`<div class="search-progress" role="status"><div class="search-progress-head"><strong>${esc(headline)}</strong><span>${esc(clock)}</span></div>${bar}<p class="search-feedback">${esc(progressText())}</p></div>`;
 };
 try{
  cancelLiveCalibration();clearPreview();clearResults();clearClash();
  const {input:asks,context}=searchInput();
  foldSettings(false);setBusy(true);renderStats();drawGraph();
  $('cancel-generate').focus();
  const input={...asks,...currentObjective(),
   ...(coordinate?{search_method:'coordinate_passes',passes:Number($('optimizer-passes').value)}:{
    search_method:rust?'rust':'exact_ordinary_staged',
    time_limit_seconds:timeLimit,
    ...(selectedPreset()==='recoil'?{quick_build:true}:{}),
    ...(autoBudget()?{auto_budget:true}:{}),
    ...(run.runId?{run_id:run.runId}:{}),
   }),
  };
  const {result,request:r}=await run.execute(input,context,{
   onSearch(){
    started=Date.now();
    status(t('Searching. You can stop at any time.'));
    showProgress();
    progress=setInterval(showProgress,1000);
   },
   // A WebAssembly run that fell back to Node has no graceful stop: the button cancels again.
   onProgress(p){searchProgress=p;if(run.stop&&!rust&&p.solver!=='rust'&&!$('cancel-generate').dataset.stopping){run.stop=undefined;$('cancel-generate').textContent=t('Cancel search');}showProgress();},
  });
  const match=result.results.find(row=>row.status==='best_found');
  ruledOut=!match&&Boolean(result.solver?.infeasible);
  const noMatch=t(ruledOut?'No build meets all your limits.':'No matching build was found in time.');
  if(r.stat_limits){
   const ignored=result.ignored_stat_limits?.length?' '+t('Some limits were ignored: this gun has no firing-kick data.'):'';
   updateLimitFeedback((match?t('A build meets all your limits.'):noMatch)+ignored);
  }
  // Low Recoil's Max is the quick build; the lowest recoil itself is Custom's Perceived recoil (user, 2026-12-26).
  const results=result.results.some(row=>row.label==='Quick')?result.results.filter(row=>row.label!=='Max').map(row=>row.label==='Quick'?{...row,label:'Max'}:row):result.results;
  state.results={...result,results,request:r,total_budget:Number($('budget-0').value),elapsed_ms:Date.now()-started};state.resultIndex=Math.max(0,result.auto_budget?results.findIndex(row=>row.label==='Balanced'):0);
  clearInterval(progress);
  if(ruledOut){state.results=null;$('results').replaceChildren();foldSettings(true);}
  else{resultPanel.render();foldSettings(false);}
  const incomplete=result.solver?.exhausted===false;
  status(!match?noMatch:t(result.solver?.interrupted?'Search stopped. These are the best builds found so far.':incomplete?'Time ran out. These are the best builds found so far.':'Search complete.'));
 }catch(error){clearInterval(progress);const cancelled=error.name==='AbortError';foldSettings(true);feedback(cancelled?t('Search cancelled. Your build is unchanged.'):t(error.message),!cancelled);status(cancelled?t('Search cancelled.'):t(error.message),!cancelled);$('results').scrollIntoView({block:'nearest'});}
 finally{clearInterval(progress);const restoreFocus=document.activeElement===$('cancel-generate');state.searchController=null;$('cancel-generate').textContent=t('Cancel search');$('cancel-generate').removeAttribute('data-stopping');$('cancel-generate').removeAttribute('aria-disabled');setBusy(false);if(restoreFocus)$($('generate').hidden?'change-settings':'generate').focus();}
 if(ruledOut)nameClash();
};
$('cancel-generate').onclick=()=>{const cancel=$('cancel-generate'),run=state.searchController;if(!run||run.signal.aborted)return;
 // First click on a Rust run: graceful stop (Best found rows). A second click cancels outright.
 if(run.stop&&!cancel.dataset.stopping){cancel.dataset.stopping='1';cancel.textContent=t('Stopping… (click to cancel)');run.stop().catch(()=>{});return;}
 cancel.textContent=t('Cancelling…');cancel.setAttribute('aria-disabled','true');run.abort();};

const scoreInfo=createPopover({id:'optimizer-score-tooltip',className:'solution-info-card',width:300,placement:'above',expands:true});
const hideAccuracyInfo=()=>scoreInfo.hide();
const resultPanel=createResults({state,evaluate:request=>api('evaluate',request),names:{full:name,short:shortName},modeName,goalName,slotName,
 slotRank:slot=>slotRank(slot?displaySocket(slot):0),mounted,controlsAt,objectiveRequest,status,setGenerateAction,scoreInfo,
 redraw:()=>{renderStats();drawGraph();},
 equip(run,row){
  const changedContext=$('weapon').value!==run.weapon_id||$('mode').value!==run.mode;
  $('weapon').value=run.weapon_id;$('mode').value=run.mode;
  if(changedContext){state.locks.clear();state.slot=null;}
  if(run.request?.shot_count)$('shots').value=run.request.shot_count;
  state.appliedObjective=objectiveRequest(run.request??run);
  state.config=structuredClone(row.config);state.tunes=structuredClone(row.tunes);tab('builder');evaluate().then(()=>status(t('Build equipped.')));pane('weapon');
 },
 save:(...build)=>showSavedBuilds(...build),getCode:build=>openGetCode(build)});
function showAccuracyInfo(button,objective){
 if(objective.preset==='custom'){
  const list=objective.objective.map(({stat,direction})=>`${customStatLabel(stat)} (${t(direction==='lower'?'Lower':'Higher')})`).join(', ')||t('Add at least one stat to the priority list.');
  scoreInfo.show(button,`<strong>${esc(t('Custom'))}</strong><p>${esc(list)}</p><p>${esc(t('Builds rank on the first stat; each next stat breaks exact ties.'))}</p>`);
  return;
 }
 const template=presetTemplates[objective.all_round?'allround':objective.preset],weights=objective[template.field];
 const total=Object.values(weights).reduce((sum,value)=>sum+value,0);
 const mix=Object.entries(template.labels).map(([key,label])=>`${t(label)} ${fmt(total>0?100*weights[key]/total:0)}%`).join(', ');
 scoreInfo.show(button,`<strong>${esc(t(template.title))}</strong><p>${esc(t(template.summary))}</p><p>${esc(mix)}</p>${objective.all_round?'':`<p>${esc(t('Cutting a large part of the recoil earns more than cutting a small one. Slower fire lowers recoil, because the aim recovers between shots.'))}</p>`}`);
}
for(const info of document.querySelectorAll('[data-rule-info]')){
 const help=$(info.dataset.ruleInfo),explain=()=>scoreInfo.show(info,`<strong>${esc(info.previousSibling.textContent)}</strong><p>${esc(help.textContent)}</p>`);
 info.onmouseenter=info.onfocus=info.onclick=explain;info.onmouseleave=info.onblur=hideAccuracyInfo;info.onkeydown=e=>{if(e.key==='Escape')hideAccuracyInfo();};
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.optimizer-score-info'))hideAccuracyInfo();});
window.addEventListener('resize',hideAccuracyInfo);document.addEventListener('scroll',hideAccuracyInfo,true);
createGunWindow({weapons:()=>state.catalog.weapons,name,portrait:id=>portrait(id,'GUN',undefined,false),choose:id=>{$('weapon').value=id;evaluate({reset:true});}});
$('mode').onchange=()=>evaluate({reset:true});$('reset').onclick=()=>evaluate({reset:true});$('shots').onchange=()=>evaluate();$('view').onchange=drawGraph;

const showSavedBuilds=createSavedBuildsWindow({name,modeName,current:()=>resultPanel.shown()??[{...equippedRequest(),locked_slots:[...state.locks]}],apply:applyBuild,makeCode,copy:copyCode,setBusy,status});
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
   const {preset,all_round}=state.appliedObjective,field=presetTemplates[preset].field;
   $('optimizer-preset').value=all_round?'allround':preset;
   if(preset==='custom')customObjective.set(state.appliedObjective.objective);
   $('optimizer-search-method').value=state.appliedObjective.search_method??'exact_ordinary_staged';
   if(build.search_method==='coordinate_passes'&&['6','12','20'].includes(String(build.passes)))$('optimizer-passes').value=String(build.passes);
   syncSearchMethod();
   redistribution=undefined;
   if(preset!=='custom'&&!all_round)Object.assign(weightSelections[preset],state.appliedObjective[field]);
   if(weightLimit.checked)normalizeWeights(weightSelections[preset]);
   updatePreset();
   foldSettings(true);
  }
  state.locks=new Set(build.locked_slots.filter(path=>model.build.slots.some(s=>s.slotPath===path)));
  tab('builder');renderSlots();updateActions();findBuild.render();pane('weapon');$('saved-builds-dialog').close();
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
let codeBuild=null;
const mapUrl=new URL('./data/deltaforceapi_map.json?v=32e8e238dc086baa',location.href);
const madeCodes=new Map();  // One request per build and server.
const codeRegion=()=>recall('code-region')==='global'?'global':'garena';
function showCodeRegion(){$('code-region').value=$('saved-code-region').value=codeRegion();}
showCodeRegion();
function makeCode(build,region=codeRegion()){
 const key=JSON.stringify([region,build.weapon_id,build.config,build.tunes]);
 if(!madeCodes.has(key)){
  const made=(async()=>{
   const model=await api('evaluate',{...build,...legacyFlag()}),{mounted}=model.build;
   if(build.config.some(c=>!mounted.some(m=>m.slotPath===c.slotPath&&m.itemId===c.itemId)))throw Error('DeltaForceAPI could not make a code for this build.');
   return {region,text:await createBuildCode({weapon_id:build.weapon_id,mounted,tunes:model.tunes},region,{mapUrl})};
  })();
  madeCodes.set(key,made);made.catch(()=>madeCodes.delete(key));
 }
 return madeCodes.get(key);
}
async function copyCode(text,note){
 try{await navigator.clipboard.writeText(text);note.textContent=t('Copied.');return true;}catch{note.textContent=t('The browser blocked copying: {code}',{code:text});return false;}
}
function clearCode(){$('made-code').hidden=true;$('get-code-status').textContent='';}
function openGetCode(build){codeBuild=build;clearCode();openDialog($('get-code-dialog'));}
for(const id of ['code-region','saved-code-region'])$(id).onchange=()=>{remember('code-region',$(id).value);showCodeRegion();clearCode();};
$('get-code-form').onsubmit=async event=>{
 event.preventDefault();
 const build=codeBuild,region=$('code-region').value,button=event.submitter,current=()=>codeBuild===build&&$('code-region').value===region;
 clearCode();$('get-code-status').textContent=t('Creating the code…');button.disabled=true;
 try{
  const {text}=await makeCode(build,region);
  if(current()){$('made-code-text').value=text;$('made-code').hidden=false;$('get-code-status').textContent='';}
 }catch(error){if(current())$('get-code-status').textContent=t(error.message);}finally{button.disabled=false;}
};
$('copy-code').onclick=async()=>{if(!await copyCode($('made-code-text').value,$('get-code-status')))$('made-code-text').select();};
$('open-import-code').onclick=()=>{$('import-code-status').textContent='';openDialog($('import-code-dialog'));$('import-code').focus();};
$('import-code-form').onsubmit=async event=>{
 event.preventDefault();setBusy(true);$('import-code-status').textContent=t('Reading the build code…');
 try{
  const {code,label,mode}=parseBuildCode($('import-code').value);
  const decoded=await decodeBuildCode(code,{mapUrl});
  await applyBuild({...decoded,mode:mode??$('mode').value,shot_count:Number($('shots').value)||20,locked_slots:[]},t('The Workshop could not mount every part of this build.'));
  $('import-code-dialog').close();$('import-code').value='';
  status(t('Imported {code} in {mode}.',{code,mode:modeName($('mode').value)})+(label&&!mode?' '+t('The mode "{mode}" is not known here, so the current one was kept.',{mode:label}):''));
 }catch(error){$('import-code-status').textContent=t(error.message);}finally{setBusy(false);}
};
$('export').onclick=()=>{const blob=new Blob([JSON.stringify({request:equippedRequest(),locked_slots:[...state.locks],model:state.model,optimization:state.results},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`delta-${$('weapon').value}-${$('mode').value}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
await prepareImageCache();
try{setBusy(true);state.catalog=await api('catalog');state.catalog.weapons.sort((a,b)=>a.name.localeCompare(b.name));
 // Back to the gun and mode of the last visit.
 const last=recall('last');
 $('weapon').value=state.catalog.weapons.some(w=>w.id===last?.weapon)?last.weapon:'18010000001';
 if(Object.hasOwn(modeNames,last?.mode))$('mode').value=last.mode;
 await evaluate();}catch(error){console.error(error);status(t('The Workshop could not load. Reload the page to try again.'),true);}
function showAllStats(all){document.querySelector('.stats-pane').classList.toggle('folded',!all);$('all-stats').setAttribute('aria-pressed',String(all));$('all-stats').textContent=t(all?'Show fewer stats':'Show all stats');}
$('all-stats').onclick=()=>{const all=$('all-stats').getAttribute('aria-pressed')!=='true';remember('all-stats',all);showAllStats(all);};
showAllStats(recall('all-stats')===true);
$('language').onchange=async()=>{
 clearClash();await setLanguage($('language').value);remember('language',language());translatePage();
 // Everything on the page is drawn again from the same build.
 status('');showAllStats($('all-stats').getAttribute('aria-pressed')==='true');
 customObjective.refresh();detailedLimits.refresh();$('optimizer-weight-sliders').dataset.preset='';setGenerateAction(Boolean(state.results));
 updateLimitFeedback();render();if(state.results)resultPanel.render();
};
$('open-source-notes').onclick=()=>openDialog($('source-notes-dialog'));

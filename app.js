import {attachmentBudget, budgetBar, createGenerateRun, slotState} from './generate-run.mjs?v=888f9e0017f6fca7';
import {createClient} from './deployment.js?v=888f9e0017f6fca7';
import {createFindBuild} from './find-build.js?v=888f9e0017f6fca7';
import {createGunWindow} from './gun-window.js?v=888f9e0017f6fca7';
import {imageLoaded,prepareImageCache} from './image-loading.js?v=888f9e0017f6fca7';
import {createSavedBuildStore,savedScoringNote} from './saved-builds.js?v=888f9e0017f6fca7';
import {decodeBuildCode,parseBuildCode} from './build-code.js?v=888f9e0017f6fca7';
import {slotIcons} from './assets/slot-icons.js?v=888f9e0017f6fca7';
import {portraits} from './assets/portraits.js?v=888f9e0017f6fca7';
import {statChanges,groupStatChanges,tacticalBenefits} from './part-comparisons.js?v=888f9e0017f6fca7';
import {majorStatGroups,cardSections,keySections,statDefinition} from './stat-definitions.js?v=888f9e0017f6fca7';
import {createStatResponseView} from './stat-response-view.js?v=888f9e0017f6fca7';
import {createRecoilChart} from './recoil-chart.js?v=888f9e0017f6fca7';
import {createWeaponImage} from './weapon-layers.js?v=888f9e0017f6fca7';
import {defaultRecoilWeights,distributeWeightPoints} from './optimizer_weights.mjs?v=888f9e0017f6fca7';
import {detailedStats,familyConflict} from './detailed-stats.mjs?v=888f9e0017f6fca7';
import {createDetailedLimits,formatDetailed} from './detailed-limits.js?v=888f9e0017f6fca7';
import {createCustomObjective,customStatLabel} from './custom-objective.js?v=888f9e0017f6fca7';
import {$,esc,setPressed,bindToggleGroup} from './ui/dom.js?v=888f9e0017f6fca7';
import {fmt,plural,signed} from './ui/format.js?v=888f9e0017f6fca7';
import {firstLanguage,gameName,language,languages,matches,setLanguage,t,translatePage} from './ui/i18n.js?v=888f9e0017f6fca7';
import {recall,remember} from './ui/store.js?v=888f9e0017f6fca7';
import {riserIds,sockets,tuningDisplay,tuningLabel} from './part-labels.js?v=888f9e0017f6fca7';
import {initDialogs,openDialog} from './ui/dialog.js?v=888f9e0017f6fca7';
import {createPopover} from './ui/popover.js?v=888f9e0017f6fca7';
$('language').innerHTML=Object.entries(languages).map(([code,label])=>`<option value="${code}">${label}</option>`).join('');
await setLanguage(firstLanguage(recall('language'),navigator.languages));
translatePage();
$('language').value=language();
initDialogs();
const detailedLimits=createDetailedLimits($('detailed-limits'),()=>{
 $('detailed-limit-status').hidden=!detailedLimits.active();
 syncSearchMethod();updateLimitFeedback();updateActions();
});
const updateWeaponImage=createWeaponImage({canvas:$('gun-assembly'),fallback:$('gun-image'),caption:$('gun-image-caption')});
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
function setBusy(value){state.busy=value;document.querySelectorAll('button,input,select').forEach(el=>el.disabled=value);updateSearchButton();$('cancel-generate').disabled=!state.searchController||state.searchController.signal.aborted;document.body.setAttribute('aria-busy',String(value));if(!value){detailedLimits.refreshPicker();updateActions();}}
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
function clearResults(){setGenerateAction(false);foldSettings(true);updateLimitFeedback();updateSearchNote();hideAccuracyInfo();solutionPreviewSerial++;solutionPreviewCache.clear();state.solutionPreview=null;state.solutionPreviewLoading=false;state.results=null;$('results').replaceChildren();}
function clearPreview(){state.previewSerial++;state.preview=null;state.previewLoading=false;$('preview-summary').hidden=true;}
const showPane=bindToggleGroup(document.querySelectorAll('.mobile-nav [data-pane]'),'pane',value=>{document.querySelector('.workspace').dataset.pane=value;});
function pane(value){document.querySelector('.workspace').dataset.pane=value;showPane(value);}
function tab(value){clearPreview();state.tab=value;for(const id of ['builder','optimizer']){$(`${id}-panel`).hidden=id!==value;$(`${id}-tab`).setAttribute('aria-selected',String(id===value));$(`${id}-tab`).tabIndex=id===value?0:-1;}if(state.model){renderTuning();renderStats();drawGraph();updateActions();if(value==='optimizer')findBuild.render();}if(value==='optimizer')pane('parts');}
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
 const mode=$('mode').value;
 for(const label of document.querySelectorAll('[data-weapon-name]'))label.textContent=name($('weapon').value);
 setPressed(document.querySelectorAll('[data-mode]'),button=>button.dataset.mode===mode);
 $('price-note').hidden=mode!=='sol';
 $('operations-budgets').hidden=mode!=='sol';
 remember('last',{weapon:$('weapon').value,mode});
 findBuild.refresh();renderParts();renderTuning();renderStats();drawGraph();updateActions();updatePreset();
}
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
 return `<span class="default-slot-icon" aria-hidden="true" style="--slot-x:${x}%;--slot-y:${y}%"></span>`;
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
 const emptyName=slot.defaultItemId?t('Stock part'):t('No attachment');
 const filtered=ids.filter(id=>!query||(id?matches(query,name(id),englishName(id),id):matches(query,emptyName,'default none'))).sort((a,b)=>rank(b)-rank(a)||tier(b)-tier(a)||(costs[a]??Infinity)-(costs[b]??Infinity)||name(a).localeCompare(name(b)));
 $('part-count').textContent=`${filtered.length} / ${ids.length}`;
 const previousScroll=$('parts-list').scrollTop,selected=state.preview?.id??equippedId();
 $('parts-list').innerHTML=filtered.map(id=>partCard(id,slot,{label:id?name(id):emptyName,selected:id===selected,equipped:id===equippedId()})).join('')||`<p class="helper">${esc(t('No matching attachments.'))}</p>`;
 // Keep and Exclude sit under the part they act on.
 const under=[...$('parts-list').children].find(card=>card.dataset.part===selected);
 if(under)under.after(partActions);else $('selection-actions').prepend(partActions);
 hidePartTooltip();
 $('parts-list').querySelectorAll('[data-part]').forEach(card=>{card.onclick=e=>pressCard(card,e);card.onmouseenter=()=>showPartTooltip(card);card.onmouseleave=event=>{if(!partTooltip.contains(event.relatedTarget))partTooltip.scheduleHide();};card.onfocus=()=>requestAnimationFrame(()=>{if(card.isConnected&&document.activeElement===card)showPartTooltip(card);});card.onblur=()=>partTooltip.scheduleHide();});
 updateActions();refreshPartComparisons();
 $('parts-list').scrollTop=previousScroll;  // After the stat lines are painted: they change the card heights.
}
const partActions=$('part-actions');
const partCard=(id,slot,{label=name(id),selected=false,equipped=false,changes=`<span class="part-changes" data-part-changes="${esc(id)}">${esc(t('Comparing stats…'))}</span>`}={})=>
 `<button type="button" class="part-card ${equipped?'equipped':''} ${forbiddenParts.has(id)?'excluded':''} ${selected?'selected':''}" data-part="${esc(id)}" aria-pressed="${selected}">${portrait(id,sockets[slot.socketId]??'Component',slot.socketId)}<span class="part-copy"><span class="part-name">${esc(label)}</span>${changes}<small><span>${esc(costText(id))}</span><b class="part-excluded">${esc(t('Excluded'))}</b>${equipped?`<b>${esc(t('Equipped'))}</b>`:''}</small></span></button>`;
// A second press in the same place equips. The list may have moved under the pointer since the first one (Keep and Exclude
// sit under the selected card), so the press counts for the card that was pressed first.
let lastPress={id:null,at:-Infinity,x:0,y:0};
function pressCard(card,event){
 const now=performance.now(),again=event.detail>0&&now-lastPress.at<450&&Math.hypot(event.clientX-lastPress.x,event.clientY-lastPress.y)<6;
 const id=again?lastPress.id:card.dataset.part;
 lastPress={id,at:again?-Infinity:now,x:event.clientX,y:event.clientY};
 previewPart(id,again);
}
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
  try{const result=await api('evaluate',{...request(),compare_slot:state.slot});entry.loading=false;entry.before=result.stats.current;entry.items=new Map(result.comparisons.map(row=>[row.itemId,row]));}
  catch(error){entry.loading=false;entry.error=error.message;}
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
 $('parts-list').querySelectorAll('[data-part-changes]').forEach(element=>{element.innerHTML=summaryMarkup(entry,element.dataset.partChanges);});
}
const hidePartTooltip=()=>partTooltip.hide();
function showPartTooltip(card){
 if(state.busy)return;
 card.removeAttribute('title');
 partTooltip.show(card,partTooltipHtml(card,currentComparison()));refreshPartComparisons();
}
function partTooltipHtml(card,entry){
 const id=card.dataset.part,row=entry?.items?.get(id),changes=changesFor(entry,id),title=id?name(id):t(selectedSlot()?.defaultItemId?'Stock part':'No attachment');
 const body=entry?.error?`<p class="helper">${esc(t(entry.error))}</p>`:!entry||entry.loading?`<p class="helper">${esc(t('Comparing stats…'))}</p>`:!row?.available?`<p class="helper">${esc(t('Does not fit this build'))}</p>`:!changes.length?`<p class="helper">${esc(t('No stat change'))}</p>`:`<table><thead><tr><th>${esc(t('Stat'))}</th><th>${esc(t('Equipped'))}</th><th>${esc(t('This part'))}</th></tr></thead><tbody>${groupStatChanges(changes).map(group=>`<tr class="comparison-group"><th scope="rowgroup">${esc(t(group.title))}</th>${group.summary?`<td>${partNumber(group.summary.before)}</td><td class="${group.summary.tone}">${partNumber(group.summary.after)} <span class="inline-change">(${signedPartNumber(group.summary.delta)})</span></td>`:'<td></td><td></td>'}</tr>${group.details.map(change=>`<tr class="comparison-detail"><th>${esc(t(change.label))} <small>${esc(t(change.unit))}</small></th><td>${partNumber(change.before)}</td><td class="${change.tone}">${partNumber(change.after)} <span class="inline-change">(${signedPartNumber(change.delta)})</span></td></tr>`).join('')}`).join('')}</tbody></table>`;
 return `<div class="tooltip-heading"><strong>${esc(title)}</strong><span>${esc(costText(id))}</span></div><p class="tooltip-context">${esc(t('Compared with the equipped build. The new part is at its default tuning.'))}</p>${tacticalMarkup(row)}${body}`;
}
$('parts-list').addEventListener('scroll',hidePartTooltip,{passive:true});
window.addEventListener('resize',hidePartTooltip);document.addEventListener('keydown',event=>{if(event.key==='Escape')hidePartTooltip();});
async function previewPart(id,equipAfter=false){
 cancelLiveCalibration();
 if(state.busy)return;if(id===equippedId()){cancelPreview();return;}
 const serial=++state.previewSerial;state.preview=null;state.previewLoading=true;updateActions();status(t('Comparing stats…'));
 const r=structuredClone(equippedRequest()),path=state.slot;r.config=r.config.filter(x=>x.slotPath!==path&&!x.slotPath.startsWith(path+'/'));if(id)r.config.push({slotPath:path,itemId:id});
 for(const key of Object.keys(r.tunes))if(key===path||key.startsWith(path+'/'))delete r.tunes[key];
 try{const model=await api('evaluate',r);if(serial!==state.previewSerial)return;
  if(id&&!model.build.mounted.some(m=>m.slotPath===path&&m.itemId===id))throw Error('This attachment does not fit the current build.');
  state.preview={id,model};state.previewLoading=false;renderParts();renderTuning();renderStats();drawGraph();status(t('Trying {part}. Press Equip attachment to keep it.',{part:id?name(id):t('Stock part')}));
  if(equipAfter)equipPreview();
 }catch(error){if(serial!==state.previewSerial)return;state.previewLoading=false;updateActions();status(t(error.message),true);}
}
function cancelPreview(){clearPreview();renderParts();renderTuning();renderStats();drawGraph();updateActions();status('');}
function equipPreview(){cancelLiveCalibration();if(!state.preview||state.previewLoading)return;const model=state.preview.model;clearPreview();adopt(model);$('parts-list').scrollTop=0;status(t('Attachment equipped.'));}
function updateActions(){
 const keep=$('keep-slot'),locked=state.locks.has(state.slot);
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
 keep.disabled=state.busy||!selectedSlot();
 keep.setAttribute('aria-pressed',String(locked));
 keep.textContent=t(locked?'Kept':'Keep this slot');
 keep.title=t('Keep: the search leaves this slot as it is.');
 const part=mounted(state.slot),allLocked=state.config.length>0&&state.config.every(x=>state.locks.has(x.slotPath));$('lock').disabled=state.busy||!state.config.length;$('lock').setAttribute('aria-pressed',String(allLocked));$('lock').textContent=t(allLocked?'Release all kept':'Keep all equipped');
 $('generate').disabled=state.busy||!validWeightSelection()||!detailedLimits.valid();
 $('equip').hidden=!state.preview&&!state.previewLoading;$('equip').disabled=state.busy||state.previewLoading||!state.preview;$('equip').textContent=t(state.previewLoading?'Comparing stats…':'Equip attachment');$('cancel-preview').hidden=!state.preview&&!state.previewLoading;
 const shown=itemId?name(itemId):t(selectedSlot()?.defaultItemId?'Stock part':'No attachment');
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
for(const strip of document.querySelectorAll('[data-rule]'))strip.onclick=event=>{
 const button=event.target.closest('[data-on]');if(!button)return;
 $(strip.dataset.rule).checked=Boolean(button.dataset.on);updateActions();
};
// The must-haves (find-build.js) act on the same build as Edit by hand.
const findBuild=createFindBuild({
 evaluate:request=>api('evaluate',request),
 context:()=>{const base={weapon_id:$('weapon').value,mode:$('mode').value,...legacyFlag()};
  return {...base,key:JSON.stringify(base),hidden:base.mode==='bd'?state.catalog.shop.hiddenItemIds:[],category:id=>state.catalog.slots[id]};},
 build:()=>({config:state.config,locks:state.locks,rpm:state.model.stats.current.weaponStats.fireRateRpm,fireParts:state.model.fire_timing_parts}),
 names:{short:shortName,full:name,english:englishName},
 slotName,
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
/** In one step: empty the `remove` slots, mount the `add` rows, and keep the `keep` slots. */
async function changeParts({remove,add,keep}){
 if(state.busy)return;
 const gone=[...remove,...add.map(row=>row.slotPath)],stays=path=>!gone.some(slot=>path===slot||path.startsWith(slot+'/'));
 const next={...structuredClone(equippedRequest()),config:[...state.config.filter(row=>stays(row.slotPath)),...add]};
 next.tunes=Object.fromEntries(Object.entries(next.tunes).filter(([path])=>stays(path)));
 cancelLiveCalibration();clearPreview();if(state.results)clearResults();
 setBusy(true);status('');
 try{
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
 if(state.locks.has(state.slot))state.locks.delete(state.slot);
 else state.locks.add(state.slot);
 refreshLocks();
};
$('lock').onclick=()=>{
 const allLocked=state.config.every(x=>state.locks.has(x.slotPath));
 for(const {slotPath} of state.config)if(allLocked)state.locks.delete(slotPath);else state.locks.add(slotPath);
 refreshLocks();
};
$('clear-optimizer-constraints').onclick=()=>{state.locks.clear();forbiddenParts.clear();refreshLocks();findBuild.render();status(t('Kept slots released and exclusions cleared.'));};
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
// A part's sliders in the order the game lists them.
const controlsAt=(model,path)=>model.controls.filter(control=>control.slotPath===path).reverse();
const atDefault=slider=>Math.abs((state.tunes[slider.slotPath]?.[slider.id]??slider.value)-slider.control.range.defaultValue)<1e-6;
// The selected slot's equipped part, tuned beside the parts list. A previewed part is tuned after it is equipped.
function renderTuning(){
 const previewing=Boolean(state.preview),controls=controlsAt(previewing?state.preview.model:state.model,state.slot);
 $('calibration').hidden=!controls.length;$('reset-tuning').hidden=previewing;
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
// depend on the part's own sliders, so a drag reuses it.
let tuningReference={key:null,current:null};
async function renderTuningEffects(){
 const path=state.slot,controls=controlsAt(state.model,path),box=$('tuning-effects');
 if(state.preview||!controls.length)return;
 if(controls.every(atDefault)){box.textContent=t('Default tuning. Move a slider to see what it changes.');return;}
 const tunes=structuredClone(state.tunes);delete tunes[path];
 const reference={...equippedRequest(),tunes},key=JSON.stringify(reference);
 if(tuningReference.key!==key){
  tuningReference={key,current:null};box.textContent=t('Comparing stats…');
  try{const model=await api('evaluate',reference);if(tuningReference.key!==key)return;tuningReference.current=model.stats.current;}
  catch(error){if(tuningReference.key===key){tuningReference.key=null;box.textContent=t('Comparison unavailable');}return;}
  // The slot, preview or sliders may have moved on while it loaded.
  return renderTuningEffects();
 }
 if(!tuningReference.current)return;
 // Held and unstable breath sway, airborne ADS and laser aim are fixed multiples of (or equal to) a stat already listed.
 const derived=/^(stability\.breathLegend\.|handling\.airborneAdsTimeMs|waist\.laserAim)/;
 const changes=statChanges(tuningReference.current,state.model.stats.current).filter(({path})=>!derived.test(path));
 box.innerHTML=`<b>${esc(t('Against default tuning'))}</b> `+(changes.map(({label,unit,delta,tone})=>`<span class="${tone}">${esc(t(label))} ${signedPartNumber(delta)}${unitSuffix(unit)?' '+esc(t(unit)):''}</span>`).join(' ')||esc(t('No stat change')));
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
  return `<div${damage?` title="${esc(t(pellets?'Damage per pellet {damage}, armor damage {armor}':'Damage {damage}, armor damage {armor}',{damage:fmt(ws.damage,1),armor:fmt(ws.armorDamage,1)}))}"`:''}><span>${esc(t(label))}${damage?` <button type="button" class="stat-info" id="damage-curve" aria-label="${esc(t('Damage over distance'))}" title="${esc(t('Damage over distance'))}">i</button>`:''}</span><strong>${fmt(ws[key],digits)}${damage?pellets:''} <small>${esc(t(damage&&pellets?'pellets':unit))}</small>${tone?` <em class="${tone}">${diff>0?'+':''}${fmt(diff,digits)}</em>`:''}</strong></div>`;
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
 allround:{title:'All-Round',summary:'The best trade of recoil for speed: at least 2.15 m/s while aiming where a build can, then ADS time and ADS movement speed equally, and sprint to fire a little. It gives up 1% more felt recoil only for over 1% more speed, prefers the steadiest of the builds that trade nearly as well (down to 28% of a stock AKM\'s recoil), and never passes 35% of a stock AKM\'s felt recoil. Burst and single fire: at most 55% of the weapon\'s own stock recoil. In Detonation, Min is the cheapest build within these limits that is no slower than the stock weapon, and Balanced the best value between Min and Max. Bolt actions, the bow and weapons that can\'t reach the limit get the Low Recoil build.',defaults:defaultRecoilWeights,labels:{pattern:'Recoil Pattern',kick:'Kick',camera:'Camera Shake'},field:'weights'},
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
 const minimums=['control','handling','stability','accuracy'].filter(k=>$('minimum-'+k).value!=='').length,limits=$('limit-rows').children.length;
 $('more-summary').textContent=[minimums+limits&&plural(minimums+limits,'{n} stat limit','{n} stat limits'),state.locks.size&&plural(state.locks.size,'{n} slot kept','{n} slots kept'),forbiddenParts.size&&plural(forbiddenParts.size,'{n} part excluded','{n} parts excluded')].filter(Boolean).join(', ');
 const {long,short}=findBuild.says();
 if(suppressedOnly()){long.push(t('Suppressed.'));short.push(t('Suppressed'));}
 if($('exclude-lasers').checked&&state.model.laser_parts.length){long.push(t('No lasers.'));short.push(t('No lasers'));}
 $('search-says').textContent=long.join(' ');
 const mode=$('mode').value,budget=mode==='sol'?[t('Budget {price}',{price:fmt(Number($('budget-0').value),0)})]:[];
 $('find-picks').textContent=[modeName(mode),goalName(),...budget,...short].join(', ');
}
// The line above the button stays during a search, so Stop takes the place of the button that was pressed.
function foldSettings(open){$('find-settings').hidden=!open;$('find-done').hidden=open;$('search-says').hidden=!open&&Boolean(state.results);updateSearchButton();if(open)findBuild.render();$('optimizer-panel').scrollTop=0;}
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
 if($('mode').value==='sol'&&!$('budget-0').validity.valid){status(t('Enter a budget of 0 or more.'),true);$('budget-0').focus();return;}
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
  const headline=coordinate?(p?.pass?t('Pass {n} of {total}',{n:p.pass,total:p.passes}):t('Starting the search…')):proving?t(proving)+(phase&&$('mode').value==='bd'?` (${phase}/3)`:''):t('Starting the search…');
  const clock=!coordinate&&timeLimit>0?t('{n} of {total} s',{n:elapsed,total:timeLimit}):`${elapsed} s`;
  const bar=!coordinate&&timeLimit>0?`<progress value="${Math.min(elapsed,timeLimit)}" max="${timeLimit}" aria-label="${esc(t('Search time used'))}"></progress>`:`<progress aria-label="${esc(t('Search in progress'))}"></progress>`;
  $('results').innerHTML=`<div class="search-progress" role="status"><div class="search-progress-head"><strong>${esc(headline)}</strong><span>${esc(clock)}</span></div>${bar}<p class="search-feedback">${esc(progressText())}</p></div>`;
 };
 try{
  cancelLiveCalibration();clearPreview();clearResults();
  const rules=findBuild.rules();
  foldSettings(false);setBusy(true);renderStats();drawGraph();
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
  if(suppressedOnly())input.suppressed=true;
  if(rules.one_of)input.one_of=rules.one_of;
  if(detailedLimits.active())input.stat_limits=detailedLimits.values();
  if(input.mode==='sol')input.budget=attachmentBudget(Number($('budget-0').value),{name:name(input.weapon_id),price:state.catalog.weapons.find(w=>w.id===input.weapon_id).price});
  const costs=input.mode==='bd'?state.catalog.shop.partCosts:state.catalog.prices;
  const {result,request:r}=await run.execute(input,{build:state.model.build,locks:new Set([...state.locks,...rules.keep]),forbiddenParts,switchedOffParts:[...rules.off,...$('exclude-lasers').checked?state.model.laser_parts:[]],costs,name},{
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
  const noMatch=t(result.solver?.infeasible?'No build meets all your limits.':'No matching build was found in time.');
  if(r.stat_limits){
   const ignored=result.ignored_stat_limits?.length?' '+t('Some limits were ignored: this gun has no firing-kick data.'):'';
   updateLimitFeedback((match?t('A build meets all your limits.'):noMatch)+ignored);
  }
  // Low Recoil's Max is the quick build; the lowest recoil itself is Custom's Perceived recoil (user, 2026-12-26).
  const results=result.results.some(row=>row.label==='Quick')?result.results.filter(row=>row.label!=='Max').map(row=>row.label==='Quick'?{...row,label:'Max'}:row):result.results;
  state.results={...result,results,request:r,total_budget:Number($('budget-0').value),elapsed_ms:Date.now()-started};state.resultIndex=0;
  clearInterval(progress);renderResults();foldSettings(false);
  const incomplete=result.solver?.exhausted===false;
  status(r.stat_limits&&!match?noMatch:t(result.solver?.interrupted?'Search stopped. These are the best builds found so far.':incomplete?'Time ran out. These are the best builds found so far.':'Search complete.'));
 }catch(error){clearInterval(progress);const cancelled=error.name==='AbortError';foldSettings(true);feedback(cancelled?t('Search cancelled. Your build is unchanged.'):t(error.message),!cancelled);status(cancelled?t('Search cancelled.'):t(error.message),!cancelled);$('results').scrollIntoView({block:'nearest'});}
 finally{clearInterval(progress);const restoreFocus=document.activeElement===$('cancel-generate');state.searchController=null;$('cancel-generate').textContent=t('Cancel search');$('cancel-generate').removeAttribute('data-stopping');$('cancel-generate').removeAttribute('aria-disabled');setBusy(false);if(restoreFocus)$($('generate').hidden?'change-settings':'generate').focus();}
};
$('cancel-generate').onclick=()=>{const cancel=$('cancel-generate'),run=state.searchController;if(!run||run.signal.aborted)return;
 // First click on a Rust run: graceful stop (Best found rows). A second click cancels outright.
 if(run.stop&&!cancel.dataset.stopping){cancel.dataset.stopping='1';cancel.textContent=t('Stopping… (click to cancel)');run.stop().catch(()=>{});return;}
 cancel.textContent=t('Cancelling…');cancel.setAttribute('aria-disabled','true');run.abort();};

let solutionPreviewSerial=0;
const solutionPreviewCache=new Map();
async function previewSolution(run,row){
 if(!row||row.status!=='best_found'){solutionPreviewSerial++;state.solutionPreview=null;state.solutionPreviewLoading=false;renderStats();drawGraph();return;}
 const payload={weapon_id:run.weapon_id,mode:run.mode,config:row.config,tunes:row.tunes,shot_count:run.request?.shot_count??20,...objectiveRequest(run.request??run)};
 const key=JSON.stringify(payload);
 if(state.solutionPreview?.key===key){state.solutionPreview.label=solutionName(row);renderStats();drawGraph();renderChecklist();return;}
 const serial=++solutionPreviewSerial;
 state.solutionPreview=null;state.solutionPreviewLoading=true;renderStats();drawGraph();
 let pending=solutionPreviewCache.get(key);
 if(!pending){pending=api('evaluate',payload);solutionPreviewCache.set(key,pending);}
 try{
  const model=await pending;
  if(serial!==solutionPreviewSerial||state.results!==run)return;
  state.solutionPreview={key,model,label:solutionName(row)};state.solutionPreviewLoading=false;
  if(state.tab==='optimizer'){renderStats();drawGraph();renderChecklist();}
 }catch(error){
  solutionPreviewCache.delete(key);
  if(serial!==solutionPreviewSerial||state.results!==run)return;
  state.solutionPreview=null;state.solutionPreviewLoading=false;renderStats();drawGraph();status(t(error.message),true);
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
function renderResults(){
 hideAccuracyInfo();
 const run=state.results,rows=run.results,row=rows[state.resultIndex];
 const rank={Max:0,'Alternate 1':1,'Alternate 2':2,Balanced:1,Min:2};
 const ordered=rows.map((r,i)=>({r,i})).sort((a,b)=>(rank[solutionName(a.r)]??3)-(rank[solutionName(b.r)]??3));
 const max=rows.find(r=>r.label==='Max'),weapon=state.catalog.weapons.find(w=>w.id===run.weapon_id);
 // Operations counts the gun into the price; Detonation shows mod budget points.
 const total=run.mode==='sol'&&Number.isFinite(weapon?.price),price=r=>r.status!=='best_found'||run.mode==='mp'?'':!Number.isFinite(r.cost)?t('Unpriced'):fmt(total?r.cost+weapon.price:r.cost,0);
 const picker=rows.length>1?`<div class="result-picker strip">${ordered.map(({r,i})=>`<button type="button" data-result="${i}" aria-pressed="${state.resultIndex===i}">${esc(t(solutionName(r)))}<small>${esc(price(r))}</small></button>`).join('')}</div>`:'';
 const gap=row.proof==='Best found'&&Number.isFinite(row.gap)?` (${t('gap {gap}',{gap:fmt(row.gap,row.label==='Min'?0:4)})})`:'';
 const meaning=row.proof==='Proven optimal'?'Every legal build was checked: none does better.':row.proof?.startsWith('Certified')?'Every legal build was checked.':'The best build found before the search ended. A better one may exist.';
 const context=`<p class="solution-context"><span class="solution-for">${esc(name(run.weapon_id))}, ${esc(modeName(run.mode))}</span>${row.proof?`<strong>${esc(t(row.proof)+gap)}</strong> <span>${esc(t(meaning))}</span>`:''}</p>`;
 const cap=run.pattern_constraint;
 const pattern=cap?`<p class="helper" id="pattern-constraint-result">${row.status==='best_found'?`${fmt(row.components.pattern)} / `:''}${fmt(cap.maximum)}</p>`:'';
 // Custom: each priority-list entry's exact value, in list order.
 const custom=run.objective&&row.objective_values?`<p class="helper" id="custom-objective-result">${run.objective.map(({stat},i)=>`${esc(customStatLabel(stat))} ${fmt(row.objective_values[i],3)}`).join(', ')}</p>`:'';
 const versus=row.differences?.length?`<p class="helper" id="alternate-result">${esc(t('{n} main parts differ from Max. Score {score}.',{n:row.differences[0],score:fmt(solutionScore(run,row)-solutionScore(run,max))}))}</p>`:'';
 const change=row.versus_max;
 const quick=change?`<p class="helper" id="quick-result">${esc(t('Recoil feels {percent}% stronger than the lowest possible. In return, ADS time goes from {time0} to {time1} ms and ADS movement from {speed0} to {speed1} m/s.',{percent:fmt(100*(change.felt_recoil-1),1),time0:fmt(change.ads_time[0],0),time1:fmt(change.ads_time[1],0),speed0:fmt(change.ads_speed[0],2),speed1:fmt(change.ads_speed[1],2)}))}</p>`:run.quick_note?`<p class="helper" id="quick-note">${esc(t(run.quick_note))}</p>`:'';
 const round=run.all_round,stock=round?.base==='AKM'?"of a stock AKM's":'of its own stock';
 const allRound=!round?'':round.level?`<p class="helper" id="all-round-result">${esc(t(`Felt recoil is {felt}% ${stock} (limit {limit}%).`,{felt:fmt(100*(row.felt??round.felt),1),limit:fmt(100*round.level,0)}))} ${esc(round.moveGoal?t('Moves at least {speed} m/s while aiming.',{speed:fmt(round.moveGoal,2)}):t('No build that fits moves 2.15 m/s while aiming.'))}</p>`
  :`<p class="helper" id="all-round-result">${esc(!round.tried?t('All-Round leaves out bolt actions and the bow, so this is the Low Recoil result.'):t(`No steady enough build gets down to {limit}% ${stock} recoil, so this is the Low Recoil result.`,{limit:fmt(100*round.tried,0)}))}</p>`;
 const note=run.alternates_note?`<p class="helper" id="alternates-note">${esc(t(run.alternates_note))}</p>`:'';
 const solver=run.solver?.name==='rust'?`<p class="helper" id="rust-result">${run.solver.engine==='wasm'?'WASM':'Rust (local)'} &middot; ${esc((run.solver.stats?.nodes??0).toLocaleString())} nodes &middot; model ${esc(run.solver.stamp?.data_hash??'')} &middot; ${esc(Object.entries(run.solver.labels??{}).map(([label,status])=>`${label} ${status==='certified'?'certified':'Best found'}`).join(', '))}</p>`:'';
 const found=row.status==='best_found';
 const score=found?`<p class="helper relative-score">${esc(t('Relative score'))} <strong>${fmt(solutionScore(run,row))}</strong> <button type="button" class="optimizer-score-info result-score-info" aria-label="${esc(t('What relative score means'))}" aria-expanded="false">i</button></p>`:'';
 const details=`<details class="search-details"><summary>${esc(t('Search details, {time} s',{time:fmt(run.elapsed_ms/1000,1)}))}</summary>${score}${round?.level?allRound:''}${versus}${quick}${pattern}${solver}</details>`;
 const reason=t(row.reason??'');
 // Operations: the typed budget. Detonation: the gun's mod budget.
 const limit=total?run.total_budget:weapon?.tier?.gunsmithLimit,paid=total?row.cost+weapon.price:row.cost;
 const known=Number.isFinite(row.cost)&&Number.isFinite(limit);
 const under=[...total&&found?[[t('Gun'),weapon.price],[t('Attachments'),row.cost]].map(([label,value])=>`<span>${esc(label)} <b>${fmt(value,0)}</b></span>`):[]].join('');
 const paidMarkup=!price(row)?'':`<div id="result-price" class="budget result-price"><span>${esc(t('Price'))}</span><strong>${price(row)}${known?` / ${fmt(limit,0)}`:''}</strong>${known?budgetBar(paid,limit):''}${under?`<small>${under}</small>`:''}</div>`;
 const gains=`<h3>${esc(t('Compared with the stock gun'))}</h3><ul id="result-gains" class="result-gains"></ul>`;
 // The tiles already show the parts, except on a phone, where they are on another screen.
 const parts=`<details id="build-list" class="build-list" ${state.partsOpen??matchMedia('(max-width:760px)').matches?'open':''}><summary>${esc(t('Parts list ({n}), to follow in the game',{n:row.config?.length??0}))}</summary><ol id="build-parts" class="build-parts"></ol></details>`;
 $('results').innerHTML=picker+context+(round&&!round.level?allRound:'')+note+(found?`${gains}${paidMarkup}${custom}${renderedDetailedLimits(row,run.stat_limits)}<div class="solution-actions"><button type="button" class="primary" data-apply="${state.resultIndex}">${esc(t('Apply build'))}</button><button type="button" class="solution-save" id="save-result-build">${esc(t('Save build'))}</button></div>${parts}`:`<h3>${esc(t(row.status==='unavailable'?'No other build':row.status==='unresolved'?'The search did not finish':'No matching build'))}</h3><p class="helper">${esc(reason)}</p>`)+details;
 if(found){$('build-list').ontoggle=event=>{state.partsOpen=event.target.open;};}
 document.querySelectorAll('[data-result]').forEach(button=>button.onclick=()=>{state.resultIndex=Number(button.dataset.result);renderResults();});
 const apply=$('results').querySelector('[data-apply]');setGenerateAction(Boolean(apply));
 if(apply)apply.onclick=()=>{
  const changedContext=$('weapon').value!==run.weapon_id||$('mode').value!==run.mode;
  $('weapon').value=run.weapon_id;$('mode').value=run.mode;
  if(changedContext){state.locks.clear();state.slot=null;}
  if(run.request?.shot_count)$('shots').value=run.request.shot_count;
  state.appliedObjective=objectiveRequest(run.request??run);
  state.config=structuredClone(row.config);state.tunes=structuredClone(row.tunes);tab('builder');evaluate().then(()=>status(t('Build equipped.')));pane('weapon');
 };
 const scoreButton=$('results').querySelector('.result-score-info');
 if(scoreButton){const explain=()=>scoreInfo.show(scoreButton,`<strong>${esc(t('Relative score'))}</strong><p>${esc(t('How much better this build does at {goal} than the stock gun, which scores 0. Higher is better. It is not one of the game\'s stats.',{goal:goalName()}))}</p>`);
  scoreButton.onmouseenter=explain;scoreButton.onfocus=explain;scoreButton.onclick=explain;scoreButton.onmouseleave=hideAccuracyInfo;scoreButton.onblur=hideAccuracyInfo;}
 if(state.tab==='optimizer')previewSolution(run,row);
 renderGains();
 if($('save-result-build'))$('save-result-build').onclick=()=>showSavedBuilds({weapon_id:run.weapon_id,mode:run.mode,config:structuredClone(row.config),tunes:structuredClone(row.tunes),shot_count:run.request?.shot_count??20,locked_slots:run.request?.locked_slots??(run.request?.fixed??[]).map(f=>f.slotPath),...objectiveRequest(run.request??run)},solutionName(row));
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
 const rank=path=>path.split('/').map((_,i,parts)=>{const slot=slots.get(parts.slice(0,i+1).join('/'));return slotRank(slot?displaySocket(slot):0);});
 const parts=model.build.mounted.filter(part=>part.source==='equipped').map(part=>({...part,rank:rank(part.slotPath)}))
  .sort((a,b)=>{const at=a.rank.findIndex((value,i)=>value!==b.rank[i]);return at<0?a.rank.length-b.rank.length:(a.rank[at]-(b.rank[at]??-1));});
 list.innerHTML=parts.map(({slotPath,itemId})=>{
  const tuning=controlsAt(model,slotPath).map(control=>`${tuningLabel(control)} ${tuningDisplay(control,control.value)}`).join(', '),before=mounted(slotPath);
  const changed=!(before?.source==='equipped'&&before.itemId===itemId);
  return `<li class="${changed?'changed':''}"><span>${esc(slots.has(slotPath)?slotName(slots.get(slotPath)):'')}</span><strong>${esc(shortName(itemId))}</strong>${tuning?`<small>${esc(tuning)}</small>`:''}</li>`;
 }).join('')||`<li>${esc(t('The stock gun, with no attachments.'))}</li>`;
}
const scoreInfo=createPopover({id:'optimizer-score-tooltip',className:'solution-info-card',width:300,placement:'above',expands:true});
const hideAccuracyInfo=()=>scoreInfo.hide();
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

const savedBuilds=createSavedBuildStore();
let saveDraft=null;
function showSavedBuilds(build={...equippedRequest(),locked_slots:[...state.locks]},suffix=''){
 saveDraft=structuredClone(build);
 $('save-build-name').value=[name(build.weapon_id),t(suffix)].filter(Boolean).join(' - ');
 $('save-build-context').textContent=[name(build.weapon_id),modeName(build.mode),plural(build.config.length,'{n} attachment','{n} attachments')].join(', ');
 $('saved-build-status').textContent='';renderSavedBuilds();openDialog($('saved-builds-dialog'));
}
function renderSavedBuilds(){
 const rows=savedBuilds.list();
 $('saved-build-list').innerHTML=rows.length?rows.map(row=>`<article class="saved-build-row"><div><strong>${esc(row.error?t(row.name):row.name)}</strong><small>${esc(row.error?t(row.error):`${name(row.build.weapon_id)}, ${modeName(row.build.mode)}`)}</small></div><div class="saved-build-actions">${row.error?'':`<button data-load-build="${esc(row.id)}">${esc(t('Load'))}</button><button data-replace-build="${esc(row.id)}" title="${esc(t('Replace this saved build with the build shown above'))}">${esc(t('Replace'))}</button>`}<button data-delete-build="${esc(row.id)}">${esc(t('Delete'))}</button></div></article>`).join(''):`<p class="helper">${esc(t('No saved builds yet.'))}</p>`;
 $('saved-build-storage').textContent=t('Cookie storage: {used} of {all} KB',{used:fmt(savedBuilds.usage()/1024),all:fmt(savedBuilds.capacity/1024)});
 $('saved-build-list').querySelectorAll('[data-load-build]').forEach(button=>button.onclick=()=>loadSavedBuild(button.dataset.loadBuild));
 $('saved-build-list').querySelectorAll('[data-replace-build]').forEach(button=>button.onclick=()=>{
  try{const old=savedBuilds.read(button.dataset.replaceBuild);savedBuilds.save(saveDraft,old.name,old.id);renderSavedBuilds();$('saved-build-status').textContent=t('Updated {name}.',{name:old.name});}catch(error){$('saved-build-status').textContent=t(error.message);}
 });
 $('saved-build-list').querySelectorAll('[data-delete-build]').forEach(button=>button.onclick=()=>{
  try{savedBuilds.remove(button.dataset.deleteBuild);renderSavedBuilds();$('saved-build-status').textContent=t('Saved build deleted.');}catch(error){$('saved-build-status').textContent=t(error.message);}
 });
}
async function loadSavedBuild(id){
 setBusy(true);$('saved-build-status').textContent=t('Loading the build…');
 try{const saved=savedBuilds.read(id);await applyBuild(saved.build,t('This build no longer matches the catalog. The saved copy was kept.'));status(`${t('Loaded {name}.',{name:saved.name})} ${t(savedScoringNote(saved.build).trim())}`);}
 catch(error){$('saved-build-status').textContent=t(error.message);}finally{setBusy(false);}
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
$('open-import-code').onclick=()=>{$('import-code-status').textContent='';openDialog($('import-code-dialog'));$('import-code').focus();};
$('import-code-form').onsubmit=async event=>{
 event.preventDefault();setBusy(true);$('import-code-status').textContent=t('Reading the build code…');
 try{
  const {code,label,mode}=parseBuildCode($('import-code').value);
  const decoded=await decodeBuildCode(code,{mapUrl:new URL('./data/deltaforceapi_map.json?v=888f9e0017f6fca7',location.href)});
  await applyBuild({...decoded,mode:mode??$('mode').value,shot_count:Number($('shots').value)||20,locked_slots:[]},t('The Workshop could not mount every part of this build.'));
  $('import-code-dialog').close();$('import-code').value='';
  status(t('Imported {code} in {mode}.',{code,mode:modeName($('mode').value)})+(label&&!mode?' '+t('The mode "{mode}" is not known here, so the current one was kept.',{mode:label}):''));
 }catch(error){$('import-code-status').textContent=t(error.message);}finally{setBusy(false);}
};
$('open-saved-builds').onclick=()=>showSavedBuilds();
$('save-build-form').onsubmit=event=>{
 event.preventDefault();
 try{const saved=savedBuilds.save(saveDraft,$('save-build-name').value);renderSavedBuilds();$('saved-build-status').textContent=t('Saved {name}.',{name:saved.name});}catch(error){$('saved-build-status').textContent=t(error.message);}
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
 await setLanguage($('language').value);remember('language',language());translatePage();
 // Everything on the page is drawn again from the same build.
 status('');showAllStats($('all-stats').getAttribute('aria-pressed')==='true');
 customObjective.refresh();detailedLimits.refresh();$('optimizer-weight-sliders').dataset.preset='';setGenerateAction(Boolean(state.results));
 updateLimitFeedback();render();if(state.results)renderResults();
};
$('open-source-notes').onclick=()=>openDialog($('source-notes-dialog'));

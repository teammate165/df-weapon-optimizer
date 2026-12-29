// The Custom preset's priority list: main and detailed stats in priority order, each lower or
// higher is better. Reorder by dragging an entry or with Alt+ArrowUp / Alt+ArrowDown on a focused entry.
import {customChoiceIds,detailedStatData,detailedStats,familyDirection,statFamilies} from './detailed-stats.mjs?v=b6ebd50386921642';
import {majorStatGroups} from './stat-definitions.js?v=b6ebd50386921642';
import {esc} from './ui/dom.js?v=b6ebd50386921642';
import {t} from './ui/i18n.js?v=b6ebd50386921642';

export const MAX_CUSTOM_ENTRIES=8;
const unsuffixed=new Set(['units','pts']);
const familyOf=stat=>Object.keys(statFamilies).find(family=>family===stat||statFamilies[family].includes(stat));
const choices=()=>[
 // Lowest Recoil's score at the default weights (tools/custom_objective.mjs PERCEIVED_RECOIL): lower only.
 {stat:'perceivedRecoil',label:t('Perceived recoil'),lowerOnly:true},
 ...majorStatGroups.map(({title})=>({stat:title.toLowerCase(),label:t(title)})),
 ...customChoiceIds().map(id=>{const {label,unit}=detailedStats[id];
  return {stat:id,label:unsuffixed.has(unit)?t(label):`${t(label)} (${t(unit)})`};}),
];
export const customStatLabel=stat=>choices().find(choice=>choice.stat===stat)?.label??t(detailedStats[stat]?.label??stat); // a saved list may hold a stat no longer offered

/** Bind the list in `root` (holding #custom-objective-list and #custom-objective-add); `onChange` runs after every
 * edit. Returns {value, set, setUnavailable, unavailable}: value() is the request's `objective`, [{stat, direction}] in
 * priority order; unavailable() the label of the first listed stat this weapon has no data for. */
export function createCustomObjective(root,onChange){
 const list=root.querySelector('#custom-objective-list'),add=root.querySelector('#custom-objective-add');
 let entries=[],dragged=null,missing=new Set();
 const labelOf=stat=>missing.has(stat)?t('{stat} (no {data})',{stat:customStatLabel(stat),data:t(detailedStatData(stat))}):customStatLabel(stat);
 function render(focusStat){
  list.innerHTML=entries.map(({stat,direction},i)=>{const label=esc(labelOf(stat)),way=t(direction==='lower'?'Lower':'Higher'),fixed=choices().find(c=>c.stat===stat)?.lowerOnly;
   return `<li data-stat="${esc(stat)}" data-direction="${direction}" tabindex="0" draggable="true" aria-label="${i+1}. ${label}, ${esc(way)}. ${esc(t('Alt+Arrow keys move it.'))}">`+
   `<span class="custom-objective-handle" aria-hidden="true" title="${esc(t('Drag to reorder'))}">&#8942;&#8942;</span><span class="custom-objective-rank">${i+1}</span><span class="custom-objective-label">${label}</span>`+
   `<button type="button" class="custom-objective-direction"${fixed?' disabled':''} aria-label="${label}: ${esc(way)}" title="${esc(t(fixed?'Lower is better':'Switch between higher and lower'))}">${esc(way)}</button>`+
   `<button type="button" class="custom-objective-remove" aria-label="${esc(t('Remove'))} ${label}" title="${esc(t('Remove'))} ${label}">&times;</button></li>`;}).join('');
  const listed=new Set(entries.map(entry=>entry.stat));
  add.innerHTML=`<option value="">+ ${esc(t('Add a stat'))}</option>`+[undefined,...Object.keys(statFamilies)].map(family=>{
   const options=choices().filter(choice=>familyOf(choice.stat)===family&&!listed.has(choice.stat)).map(choice=>`<option value="${esc(choice.stat)}"${missing.has(choice.stat)?' disabled':''}>${esc(labelOf(choice.stat))}</option>`).join('');
   return family&&options?`<optgroup label="${esc(t(family[0].toUpperCase()+family.slice(1)))}">${options}</optgroup>`:options;}).join('');
  add.disabled=entries.length>=MAX_CUSTOM_ENTRIES;
  if(focusStat)list.querySelector(`li[data-stat="${CSS.escape(focusStat)}"]`)?.focus();
 }
 const changed=focusStat=>{render(focusStat);onChange?.();};
 const move=(from,to)=>{if(to<0||to>=entries.length||from===to)return false;const [entry]=entries.splice(from,1);entries.splice(to,0,entry);return true;};
 const indexOf=li=>entries.findIndex(entry=>entry.stat===li?.dataset.stat);
 add.onchange=()=>{const choice=choices().find(c=>c.stat===add.value);if(choice&&entries.length<MAX_CUSTOM_ENTRIES)entries.push({stat:choice.stat,direction:choice.lowerOnly?'lower':familyDirection(entries,choice.stat)});changed();};
 list.onclick=e=>{
  const li=e.target.closest('li'),i=indexOf(li);if(i<0)return;
  if(e.target.closest('.custom-objective-direction')){if(choices().find(c=>c.stat===entries[i].stat)?.lowerOnly)return;entries[i].direction=entries[i].direction==='lower'?'higher':'lower';changed(entries[i].stat);}
  else if(e.target.closest('.custom-objective-remove')){entries.splice(i,1);changed();add.focus();}
 };
 list.onkeydown=e=>{
  const li=e.target.closest('li'),i=indexOf(li);
  if(i<0||!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();
  if(move(i,i+(e.key==='ArrowUp'?-1:1)))changed(li.dataset.stat);
 };
 // Native drag and drop: the dragged entry lands before the entry under the pointer, or after it past its middle.
 list.ondragstart=e=>{dragged=e.target.closest('li')?.dataset.stat??null;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragged??'');};
 list.ondragover=e=>{if(dragged)e.preventDefault();};
 list.ondrop=e=>{
  e.preventDefault();
  const target=e.target.closest('li'),from=entries.findIndex(entry=>entry.stat===dragged);
  dragged=null;
  if(!target||from<0)return;
  const box=target.getBoundingClientRect();let to=indexOf(target)+(e.clientY>box.top+box.height/2?1:0);
  if(from<to)to--;
  if(move(from,to))changed(entries[to].stat);
 };
 list.ondragend=()=>{dragged=null;};
 render();
 return {
  value:()=>entries.map(entry=>({...entry})),
  setUnavailable(ids){missing=new Set(ids);render();},
  refresh:()=>render(),
  unavailable(){const entry=entries.find(({stat})=>missing.has(stat));return entry&&labelOf(entry.stat);},
  set(objective){entries=(objective??[]).filter(entry=>choices().some(c=>c.stat===entry.stat)).slice(0,MAX_CUSTOM_ENTRIES).map(({stat,direction})=>({stat,direction}));render();},
 };
}

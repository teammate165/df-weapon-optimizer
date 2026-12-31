import {detailedStatData,detailedStats,detailedValue,limitChoiceIds,statFamilies} from './detailed-stats.mjs?v=90aa25cd262d3159';
import {esc} from './ui/dom.js?v=90aa25cd262d3159';
import {locale,t} from './ui/i18n.js?v=90aa25cd262d3159';

export function createDetailedLimits(root,onChange){
  const add=root.querySelector('#add-limit');
  const picker=root.querySelector('#stat-picker');
  const menu=root.querySelector('#picker');
  const rows=root.querySelector('#limit-rows');
  const fields=new Map();
  let current;
  // Limits the solver ignores on this weapon: none of its builds has the data the stat reads.
  let ignored=new Set();
  const ignoredReason=id=>t('This gun has no {data}.',{data:t(detailedStatData(id))});

  function closePicker(){
    menu.hidden=true;
    add.setAttribute('aria-expanded','false');
  }

  function refreshPicker(){
    picker.replaceChildren(new Option(t('Choose a stat'), ''));
    const offered=limitChoiceIds().filter(id=>!fields.has(id));
    for(const [family,ids] of Object.entries(statFamilies)){
      const group=document.createElement('optgroup');
      group.label=t(family[0].toUpperCase()+family.slice(1));
      for(const id of offered.filter(id=>ids.includes(id))){
        const stat=detailedStats[id];
        const option=new Option(ignored.has(id)?t('{stat} (no {data})',{stat:t(stat.label),data:t(detailedStatData(id))}):t(stat.label),id);
        option.disabled=ignored.has(id);
        if(option.disabled)option.title=ignoredReason(id);
        group.append(option);
      }
      if(group.children.length)picker.append(group);
    }
    add.disabled=![...picker.options].some(option=>option.value&&!option.disabled);
  }

  function update(stats,ignoredIds){
    current=stats;
    if(ignoredIds){ignored=new Set(ignoredIds);refreshPicker();}
    for(const [id,{label,reference}] of fields){
      const value=detailedValue(current,id);
      const text=ignored.has(id)?ignoredReason(id)+' '+t('This limit is ignored.'):Number.isFinite(value)?t('Your build has {value}',{value:formatDetailed(id,value)}):'';
      label.title=text;
      reference.textContent=text;
    }
  }

  function addRow(id,typed){
    const {unit,direction}=detailedStats[id],name=esc(t(detailedStats[id].label)),atMost=direction==='max';
    const row=document.createElement('div');
    row.className='limit-row';
    row.innerHTML=`<label for="limit-${id}">${name}<span class="current" id="current-${id}"></span></label>
      <div class="requirement"><span aria-hidden="true" title="${esc(t(atMost?'At most':'At least'))}">${atMost?'&le;':'&ge;'}</span>
      <input id="limit-${id}" type="number" min="0" step="any" required aria-describedby="current-${id}" aria-label="${name}, ${esc(t(atMost?'At most':'At least'))}, ${esc(t(unit))}">
      <span>${esc(t(unit))}</span></div>
      <button type="button" class="remove" aria-label="${esc(t('Remove'))} ${name}" title="${esc(t('Remove'))} ${name}">&times;</button>`;
    const field=row.querySelector('input');
    const value=detailedValue(current,id);
    if(typed!==undefined)field.value=typed;
    else if(Number.isFinite(value))field.value=value;
    fields.set(id,{field,label:row.querySelector('label'),reference:row.querySelector('.current')});
    row.querySelector('.remove').onclick=()=>{
      fields.delete(id);
      row.remove();
      refreshPicker();
      add.focus();
      onChange();
    };
    field.oninput=onChange;
    rows.append(row);
    update(current);
    closePicker();
    refreshPicker();
    if(typed===undefined){field.focus();field.select();}
    onChange();
  }

  add.onclick=()=>{
    if(!menu.hidden){closePicker();return;}
    menu.hidden=false;
    add.setAttribute('aria-expanded','true');
    picker.focus();
  };
  picker.onchange=()=>{if(picker.value)addRow(picker.value);};
  picker.onkeydown=event=>{if(event.key==='Escape'){closePicker();add.focus();}};
  refreshPicker();
  return {
    update,
    active:()=>fields.size>0,
    valid:()=>[...fields.values()].every(({field})=>field.validity.valid),
    values:()=>Object.fromEntries([...fields].map(([id,{field}])=>[id,field.valueAsNumber])),
    refreshPicker,
    /** Draw the rows again in the page's language, with the values as typed. */
    refresh(){
      const typed=[...fields].map(([id,{field}])=>[id,field.value]);
      fields.clear();rows.replaceChildren();refreshPicker();
      for(const [id,value] of typed)addRow(id,value);
    },
  };
}

export function formatDetailed(id,value){
  const unit=detailedStats[id].unit;
  const number=value.toLocaleString(locale(),{maximumFractionDigits:4});
  return unit==='×'||unit==='°'?number+unit:number+' '+t(unit);
}

import {detailedStats,detailedStatRequirements,detailedValue,limitChoiceIds,statFamilies} from './detailed-stats.mjs?v=bc15550af9472673';

export function createDetailedLimits(root,onChange){
  const add=root.querySelector('#add-limit');
  const picker=root.querySelector('#stat-picker');
  const menu=root.querySelector('#picker');
  const rows=root.querySelector('#limit-rows');
  const fields=new Map();
  let current;
  // Limits the solver ignores on this weapon: the pack lacks data the stat requires (registry `requires`).
  let ignored=new Set();
  const missing=id=>detailedStats[id].requires.map(key=>detailedStatRequirements[key]??key).join(' and ');
  const ignoredReason=id=>'Not available: this weapon has no '+missing(id);

  function closePicker(){
    menu.hidden=true;
    add.setAttribute('aria-expanded','false');
  }

  function refreshPicker(){
    picker.replaceChildren(new Option('Select a stat...', ''));
    const offered=limitChoiceIds().filter(id=>!fields.has(id));
    for(const [family,ids] of Object.entries(statFamilies)){
      const group=document.createElement('optgroup');
      group.label=family[0].toUpperCase()+family.slice(1);
      for(const id of offered.filter(id=>ids.includes(id))){
        const stat=detailedStats[id];
        const option=new Option(ignored.has(id)?stat.label+' (no '+missing(id)+')':stat.label,id);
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
      const text=ignored.has(id)?ignoredReason(id)+'; this limit is ignored':Number.isFinite(value)?'Current build '+formatDetailed(id,value):'Current build value unavailable';
      label.title=text;
      reference.textContent=text;
    }
  }

  function addRow(id){
    const {label:name,unit,direction}=detailedStats[id];
    const row=document.createElement('div');
    row.className='limit-row';
    row.innerHTML=`<label for="limit-${id}">${name}<span class="current" id="current-${id}"></span></label>
      <div class="requirement"><span aria-hidden="true" title="${direction==='max'?'At most':'At least'}">${direction==='max'?'&le;':'&ge;'}</span>
      <input id="limit-${id}" type="number" min="0" step="any" required aria-describedby="current-${id}" aria-label="${name}, ${direction==='max'?'maximum':'minimum'}, ${unit}">
      <span>${unit}</span></div>
      <button type="button" class="remove" aria-label="Remove ${name}" title="Remove ${name}">&times;</button>`;
    const field=row.querySelector('input');
    const value=detailedValue(current,id);
    if(Number.isFinite(value))field.value=value;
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
    field.focus();
    field.select();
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
  };
}

export function formatDetailed(id,value){
  const unit=detailedStats[id].unit;
  const number=value.toLocaleString(undefined,{maximumFractionDigits:4});
  return unit==='×'||unit==='°'?number+unit:number+' '+unit;
}

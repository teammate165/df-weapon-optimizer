// What the game calls each socket and calibration slider, shared by the page and tools/show_build.mjs.
import {fmt} from './ui/format.js?v=90aa25cd262d3159';
import {t} from './ui/i18n.js?v=90aa25cd262d3159';
// Sight risers: scope parts that carry a sight (the same ids as tools/optimizer_mounts.mjs riserIds; tests/languages.mjs).
export const riserIds=new Set(['13210000012','13210000013','13210000014']);
export const sockets={1:'Pistol grip',2:'Barrel',3:'Stock',4:'Handguard',5:'Magazine',6:'Muzzle',7:'Front sight',8:'Foregrip',9:'Rear sight',10:'Rail bipod',11:'Optic',12:'Magazine',13:'Rear optic',14:'Tactical',15:'Front rail',16:'Rear rail',17:'Top rail',18:'Bottom rail',19:'Left rail',20:'Right rail',21:'Optic mount',22:'Unique',23:'Upgrade kit',24:'Aux optic',25:'Aux optic',26:'Aux optic',27:'Handguard',28:'Stock pad',29:'Cheek rest',30:'Grip patch',31:'Side sight',32:'Top patch',33:'Bottom patch',34:'Left patch',35:'Right patch',36:'Barrel bipod',37:'Handguard kit',38:'Stock kit',39:'Barrel kit',40:'Top sight',41:'Raised sight',43:'Grip mount',44:'Magwell',45:'Lens hood',46:'Upper guard',47:'Gas system',48:'Hammer',49:'Trigger',50:'Raised sight',51:'Heat shield',52:'Bolt',53:'Pistol grip',54:'Charging handle',55:'Bowstring',56:'Grip panel',57:'Bow limbs',58:'Bow sight',59:'Arrow rest',60:'Stabilizer',61:'Release',62:'Lever',63:'Guard sight',64:'Guard sight',65:'Handguard',66:'Magazine',67:'Stock',68:'Pistol grip',69:'Raised sight',70:'Left rail',71:'Right rail',72:'Barrel',73:'Ammo',74:'Bowstring',75:'Stock',76:'Bolt kit',77:'Muzzle',78:'Line',79:'Reel',100:'Conflict',150:'Charm'};
// Placement labels count source notches from neutral; requests retain source coordinates.
export function tuningDisplay(slider,value){
 if(slider.control.sliderType!=='Discrete')return fmt(value,3);
 // Discrete sliders show their step from the neutral position, a plain number like the continuous ones.
 const index=slider.values.findIndex(v=>Math.abs(v-value)<1e-6);
 const neutral=slider.values.findIndex(v=>Math.abs(v-slider.control.range.defaultValue)<1e-6);
 return fmt(index-neutral,3);
}
const tuningNames={'\u539a\u5ea6':'Thickness','\u957f\u5ea6':'Length','\u91cd\u91cf':'Weight','\u4f4d\u7f6e':'Position','\u91cd\u5fc3':'Balance','\u914d\u91cd':'Weight','\u77b3\u8ddd':'Eye Relief','\u7f29\u653e\u500d\u7387':'Zoom','\u6258\u816e\u677f\u5b89\u88c5\u4f4d\u7f6e':'Cheek Pad Placement','托垫安装位置':'Stock Pad Placement','\u5b89\u88c5\u4f4d\u7f6e':'Position'};
export const tuningLabel=slider=>{const raw=slider.control.labels.mainLocId.replace('authoring:','');return t(tuningNames[raw]??raw);};

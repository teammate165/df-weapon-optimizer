import {createTriggerPattern,randomMultipliers,timedRecoil} from './timed_recoil.mjs';
import {fastestHorizontalSpeed,horizontalSpeedMultiplier} from './horizontal_speed.mjs';
import {createRecoilScreeningBound} from './scoring_bounds.mjs';
import {defaultRecoilWeights,defaultAgilityWeights,legacyRecoilWeights,validateWeights} from '../builder/optimizer_weights.mjs';
import {kickCoefficients,kickScore} from './kick_score.mjs';
import {PERCEIVED_REFERENCE,perceivedSum,shakeSquared} from './perceived_recoil.mjs';
// Each preset supplies lower-is-better normalized loss plus diagnostic components.
// The engine is independent of the particular game metrics being optimized.
export const horizontalPatternLoss=(vertical,horizontal,speed)=>vertical+horizontalSpeedMultiplier(speed)*horizontal;
const handlingLoss=(components,baseline)=>{
  const ratio=(value,base)=>base>0?value/base:value;
  return 50*(ratio(components.ads_seconds,baseline.ads_seconds)+ratio(components.sprint_to_fire_seconds,baseline.sprint_to_fire_seconds));
};
export const presets = {
  agility: {
    label:'Highest Agility',
    description:'Weighted handling / hip-fire accuracy / ADS recoil loss. Default weights are 50/30/20. Accuracy minimizes idle hip-fire spread; maximum spread is excluded. Handling averages default-normalized ADS and sprint-to-fire times. Ordinary ADS ranks airborne ADS under the shared-scaling assumption. Recoil is the shared provisional ADS-only proxy for Recoil Pattern, Camera Stability and Gun Stability.',
    create(context) {
      const {pack,kernel,resolve,mode}=context;
      const recoil=presets.recoil.create({...context,legacyRecoil:true});
      const raw=(build,tunes,state=kernel.u(pack,build,{tacticalEffective:true,mode,tunes}))=>{
        const spread=pack.handling.spreadProfiles[state.references.waistSpreadProfileId];
        const standing=state.value('GSpread_Hip',spread.baseSpreadDegrees.horizontal);
        const adsRecoil=recoil.raw(build,tunes,state);
        return {accuracy:standing,
          ads_seconds:adsRecoil.ads_seconds,
          sprint_to_fire_seconds:adsRecoil.sprint_to_fire_seconds,
          recoil:recoil.score(adsRecoil),ads_pattern:adsRecoil.pattern,ads_camera:adsRecoil.camera,ads_kick:adsRecoil.kick};
      };
      const baseline=raw(resolve([]),{});
      const ratio=(value,base)=>base>0?value/base:value;
      const weights=context.request.objective_weights??defaultAgilityWeights;
      const total=validateWeights(weights,defaultAgilityWeights);
      const objectivesWeights=Object.fromEntries(Object.keys(defaultAgilityWeights).map(key=>[key,weights[key]/total]));
      const score=c=>objectivesWeights.handling*handlingLoss(c,baseline)+objectivesWeights.accuracy*100*ratio(c.accuracy,baseline.accuracy)+objectivesWeights.recoil*c.recoil;
      const objectives=c=>[score(c)];
      return {raw,baseline,score,objectives,stateReuse:{raw},branchScoring:{raw,score,objectives},solverPlan:{kind:'agility',baseline,weights:objectivesWeights,recoil:recoil.solverPlan},calibrationPriorities:[['GAiming_ADSTime','GSprintToFireTime','GSpread_Hip'],['GRecoil_H','GRecoil_V','GGunkickRandom','GGunkickSpring']],
        objectiveNames:['weighted_agility'],
        weights:{objectives:objectivesWeights,handling:{ads:0.5,sprint_to_fire:0.5},ads_recoil:recoil.weights},
        limitations:['Accuracy uses idle hip spread; moving spread is proportional and jumping mechanics remain unknown. Maximum spread is excluded.',
          'Ordinary ADS ranks airborne ADS assuming a build-independent airborne multiplier (user hypothesis; not client-verified).',
          'Range-aware hit probability is not modeled; angular spread is minimized.',
          'Handling uses equal normalized ADS/sprint-to-fire weights; recoil is an unvalidated proxy.']};
    },
  },
  recoil: {
    label:'Lowest Recoil',
    description:'Perceived recoil: the 20-point ADS Recoil Pattern, ADS Camera Shake (the recoil row\'s amplitude) and Kick (units), each squared against the stock AKM as a fixed reference scale, weighted 60/25/15 by default; the loss is relative to this weapon\'s stock build. Recoil ties break by Handling. Short magazines use the same abstract chart. Burst and single fire score one trigger pull while using the same stability components and Handling tiebreaker. Unsupported firing protocols use a legacy multiplier proxy. Source model, pending client validation.',
    // legacyRecoil: Highest Agility's recoil term (legacy pattern, 40/20/40, multiplier kick). legacyKick: the same
    // weights and multiplier kick with the chart pattern, for the M4 research fixtures (docs/optimization/m4-*).
    create({pack,request:r,kernel,resolve,mode,calculate,curves,legacyRecoil=false,legacyKick=false,recoilNorm=null}) {
      const oldKick=legacyRecoil||legacyKick;
      const norm = recoilNorm?.evaluate ?? Math.hypot;
      const normVersion = recoilNorm?.version ?? 'native-math-hypot';
      const stock=resolve([]);
      const basePath=!legacyRecoil&&calculate&&curves
        ?timedRecoil(pack,stock,{},{mode,firing:r.firing,shot_count:20},{calculate,curves,kernel},{abstractProfile:true}):null;
      const fireControl=basePath?.fire_control;
      const triggerPattern=['Burst','Single'].includes(fireControl?.selectedFireMode)
        ?createTriggerPattern(pack,kernel.u(pack,stock,{mode,tacticalEffective:true,tunes:{}}),
          fireControl,calculate,kernel,norm):null;
      // Highest Agility (legacyRecoil) keeps the earlier weights and the multiplier kick term.
      const weights = r.weights ?? (oldKick?legacyRecoilWeights:defaultRecoilWeights);
      const total = validateWeights(weights,defaultRecoilWeights);
      const weighted = Object.entries(weights).filter(([, weight]) => weight !== 0);
      // Freeze protocol eligibility per weapon/run; never reward a candidate for
      // switching to a different scoring formula or reducing magazine capacity.
      // A legal attachment can remove Auto from an otherwise automatic weapon.
      // Use one objective for the whole search space, including stock.
      const mixedFireModes=basePath?.status==='modeled'&&Object.entries(pack.combat?.specialFire?.itemOverrides??{})
        .some(([id,override])=>pack.parts?.[id]&&Array.isArray(override.supportedModes)&&!override.supportedModes.includes('Auto'));
      const chartPattern=basePath?.status==='modeled'&&!mixedFireModes;
      const patternModel=triggerPattern?.kind??(chartPattern?'ads-chart-speed-tier-v2':'legacy-multiplier-v1');
      // Kick: squared against the felt level in units, or relative to stock without a firing-kick profile
      // (tools/kick_score.mjs). It is never divided by the stock baseline in `score`.
      const kickModel=oldKick?'legacy-v1':(pack.firingKickProfile?.randomKick?'felt-v1':'gunkick-v1')+(pack.firingKickRows?'+rows':'');
      const stockState=kernel.u(pack,stock,{tacticalEffective:true,mode,tunes:{}});
      const kickParams=oldKick?null:kickCoefficients(pack,stockState);
      // Camera shake: the ADS row's amplitudes, or the multipliers alone on a weapon with no ADS shake amplitude.
      const shakeForm=shakeSquared(pack,stockState.references,(t,f)=>stockState.value(t,f),'amplitude')>0?'amplitude':'multiplier';
      const otherComponents = s => {
        const behavior=pack.handling.weaponBehaviorProfiles?.[pack.weapon.references.weaponBehaviorProfileId];
        const aiming=pack.handling.aimingProfiles[s.references.aimingProfileId];
        return {
          camera:norm(s.value('GRecoil_HShake',1),s.value('GRecoil_VShake',1)),
          shake2:shakeSquared(pack,s.references,(t,f)=>s.value(t,f),shakeForm),
          kick:kickParams?kickScore(kickParams,(target,fallback)=>s.value(target,fallback))
            :norm(s.value('GGunkickRandom',behavior?.kickScales?.randomKickScale??1),s.value('GGunkickSpring',behavior?.kickScales?.springKickScale??1)),
          kick_model:kickModel,
          ads_seconds:s.value('GAiming_ADSTime',aiming.adsOnTimeSeconds),
          sprint_to_fire_seconds:s.value('GSprintToFireTime',pack.weapon.timings.sprintToFireSeconds),
        };
      };

      // Random recoil's multiplier [H, V] per ADS recoil profile (tools/timed_recoil.mjs randomMultipliers); 1 without a chart.
      const chartMultipliers=new Map();
      const randomMultiplier=id=>{
        if(triggerPattern)return triggerPattern.randomMultiplier(id);
        const profile=pack.handling.recoilProfiles?.[id];
        if(!chartPattern||!profile)return [1,1];
        if(!chartMultipliers.has(id))chartMultipliers.set(id,randomMultipliers(profile,20));
        return chartMultipliers.get(id);
      };
      const preparedPatterns = new WeakMap();
      const raw = (build,tunes,s=kernel.u(pack,build,{tacticalEffective:true,mode,tunes}),preparedChart=null) => {
        const single=r.firing==='spam';
        const recoil=axis=>single?kernel.j(s.numeric.buckets,`GRecoil_${axis}`,`GRecoil_${axis}_singleorburst`,1):s.value(`GRecoil_${axis}`,1);
        let pattern,diagnostics={pattern_model:patternModel};
        if(triggerPattern){
          pattern=triggerPattern.score(s);
          diagnostics={pattern_model:patternModel,pattern_shots:triggerPattern.shots};
        }else if(chartPattern){
          const prepared=preparedChart?.(s);
          const cached=prepared && preparedPatterns.get(prepared);
          if(cached)return {...cached,...otherComponents(s)};
          const path=prepared??timedRecoil(pack,build,tunes,{mode,firing:r.firing,shot_count:20},{calculate,curves,kernel},{abstractProfile:true,state:s,pointsOnly:true});
          if(path.status!=='modeled')throw Error(`Candidate scoring protocol unavailable: ${path.reason}`);
          const points=path.points;
          if(points.length!==20)throw Error('Recoil scoring requires 20 source-chart points');
          const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
          const horizontal=Math.max(...xs.map(Math.abs)),vertical=Math.max(...ys)-Math.min(...ys);
          if(!Number.isFinite(horizontal)||!Number.isFinite(vertical))throw Error('Invalid recoil scoring trajectory');
          const peak=fastestHorizontalSpeed(points);
          const [mh,mv]=randomMultiplier(s.references.adsRecoilProfileId);
          pattern=horizontalPatternLoss(vertical*mv,horizontal*mh,peak.speed);
          diagnostics={pattern_model:patternModel,horizontal_distance:horizontal,
            horizontal_span:Math.max(...xs)-Math.min(...xs),vertical_excursion:vertical,
            horizontal_speed:peak.speed,horizontal_multiplier:horizontalSpeedMultiplier(peak.speed),
            horizontal_speed_window_ms:200,horizontal_speed_start_ms:peak.start_ms,
            horizontal_speed_end_ms:peak.end_ms,pattern_shots:20,random_multiplier:[mh,mv]};
          if(prepared)preparedPatterns.set(prepared,{...diagnostics,pattern});
        }else pattern=norm(recoil('H'),recoil('V'));
        return {...diagnostics,pattern,...otherComponents(s)};
      };
      const baseline=raw(stock,{});
      // Perceived recoil (tools/perceived_recoil.mjs): each term squared against the reference scale, the sum divided
      // by its stock value, so stock scores 100. The legacy form (Highest Agility, M4 fixtures) keeps stock-relative
      // linear terms divided by the weight total.
      const perceived=oldKick?null:{patternScale:patternModel==='ads-chart-speed-tier-v2'?PERCEIVED_REFERENCE.pattern:baseline.pattern,
        shakeForm,shakeScale:shakeForm==='amplitude'?PERCEIVED_REFERENCE.shake2:baseline.shake2};
      if(oldKick)for(const [key] of weighted)if(baseline[key]===0)throw Error('Cannot normalize zero baseline');
      const weightedSum=perceived?components=>perceivedSum(components,weights,perceived):components=>{
        let sum=0;
        for(const [key,weight] of weighted)sum+=weight*components[key]/baseline[key];
        return sum;
      };
      const normalizer=perceived?weightedSum(baseline):total;
      if(!(normalizer>0)||!Number.isFinite(normalizer))throw Error('Cannot normalize zero baseline');
      const score=components=>100*weightedSum(components)/normalizer;
      const objectives=c=>[score(c),handlingLoss(c,baseline)];
      const screeningBound=recoilNorm?undefined:createRecoilScreeningBound({pack,request:r,kernel,curves,calculate,raw,score,objectives,chartPattern,kickOf:s=>otherComponents(s).kick});
      return {raw,score,baseline,weights,norm,normVersion,triggerPattern,randomMultiplier,screeningBound,otherComponents,kickCoefficients:kickParams,stateReuse:{raw},branchScoring:{raw,score,objectives},solverPlan:{kind:'recoil',chartPattern,triggerPattern:Boolean(triggerPattern),weights,baseline,perceived,normalizer},calibrationPriorities:[['GRecoil_H','GRecoil_V','GRecoil_HShake','GRecoil_VShake','GGunkickRandom','GGunkickSpring'],['GAiming_ADSTime','GSprintToFireTime']],objectives,
        objectiveNames:['ads_recoil','handling'],allowTargets:true,
        limitations:triggerPattern?[triggerPattern.kind.endsWith('-chart-v1')
          ?'The pattern uses native post-shot displacements for one trigger pull, with no horizontal-speed tier or between-trigger recovery.'
          :'The source profile has no usable trigger trace. Pattern scoring uses the native horizontal and vertical recoil multipliers.']:
          chartPattern?['Pattern uses 20 post-shot source-chart points; angular motion is unverified. When the stock or candidate magazine holds fewer than 20 rounds, the trace is an abstract profile.']:
          [`Legacy recoil multiplier proxy retained: ${legacyRecoil?'Highest Agility keeps its existing recoil component':mixedFireModes?'selectable attachments can change the firing protocol':basePath?.reason??'source chart runtime unavailable'}. No horizontal-speed tiers applied.`]};
    },
  },
};

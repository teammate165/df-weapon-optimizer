import {createTriggerPattern,suddenDrop,TRIGGER_SIDEWAYS_WEIGHT,randomMultipliers,recoveredPoints,timedRecoil} from './timed_recoil.mjs?v=78cfe0d13647c58b';
import {defaultRecoilWeights,validateWeights} from '../optimizer_weights.mjs?v=78cfe0d13647c58b';
import {kickCoefficients,kickFadeSeconds,kickScore,steadyClimb} from './kick_score.mjs?v=78cfe0d13647c58b';
import {PERCEIVED_REFERENCE,perceivedSum,shakeSquared} from './perceived_recoil.mjs?v=78cfe0d13647c58b';
// Each preset supplies lower-is-better normalized loss plus diagnostic components.
// The engine is independent of the particular game metrics being optimized.
// Sideways recoil counts this many times vertical recoil (user's in-game tests; docs/optimization/recoil_generator.md#sideways-weight-2026-12-25). `SIDEWAYS_WEIGHT` in chart.rs repeats it.
export const SIDEWAYS_WEIGHT=8;
// Climb that falls suddenly makes the player's steady pull overshoot, so it counts as sideways recoil does (user, 2026-12-28;
// docs/optimization/recoil_generator.md#sudden-drops-2026-12-28).
export const horizontalPatternLoss=(vertical,horizontal,drop=0)=>vertical+SIDEWAYS_WEIGHT*horizontal+SIDEWAYS_WEIGHT*drop;
const handlingLoss=(components,baseline)=>{
  const ratio=(value,base)=>base>0?value/base:value;
  return 50*(ratio(components.ads_seconds,baseline.ads_seconds)+ratio(components.sprint_to_fire_seconds,baseline.sprint_to_fire_seconds));
};
export const presets = {
  recoil: {
    label:'Low Recoil',
    description:'Perceived recoil: the 20-point ADS Recoil Pattern, ADS Camera Shake (the recoil row\'s amplitude) and Kick (units), each squared against the stock AKM as a fixed reference scale, weighted 60/25/15 by default, with slower fire leaving less kick; the loss is relative to this weapon\'s stock build. Recoil ties break by Handling. Short magazines use the same abstract chart. Burst and single fire score one trigger pull while using the same stability components and Handling tiebreaker. Unsupported firing protocols use a legacy multiplier proxy. Source model, pending client validation.',
    create({pack,request:r,kernel,resolve,mode,calculate,curves,recoilNorm=null}) {
      const norm = recoilNorm?.evaluate ?? Math.hypot;
      const normVersion = recoilNorm?.version ?? 'native-math-hypot';
      const stock=resolve([]);
      const basePath=calculate&&curves
        ?timedRecoil(pack,stock,{},{mode,firing:r.firing,shot_count:20},{calculate,curves,kernel},{abstractProfile:true}):null;
      const fireControl=basePath?.fire_control;
      const triggerPattern=['Burst','Single'].includes(fireControl?.selectedFireMode)
        ?createTriggerPattern(pack,kernel.u(pack,stock,{mode,tacticalEffective:true,tunes:{}}),
          fireControl,calculate,kernel,norm):null;
      const weights = r.weights ?? defaultRecoilWeights;
      validateWeights(weights,defaultRecoilWeights);
      // Freeze protocol eligibility per weapon/run; never reward a candidate for
      // switching to a different scoring formula or reducing magazine capacity.
      // A legal attachment can remove Auto from an otherwise automatic weapon.
      // Use one objective for the whole search space, including stock.
      const mixedFireModes=basePath?.status==='modeled'&&Object.entries(pack.combat?.specialFire?.itemOverrides??{})
        .some(([id,override])=>pack.parts?.[id]&&Array.isArray(override.supportedModes)&&!override.supportedModes.includes('Auto'));
      const chartPattern=basePath?.status==='modeled'&&!mixedFireModes;
      const patternModel=triggerPattern?.kind??(chartPattern?'ads-chart-sideways-v3':'legacy-multiplier-v1');
      // Kick: squared against the felt level in units, or relative to stock without a firing-kick profile
      // (tools/kick_score.mjs). It is never divided by the stock baseline in `score`.
      const kickModel=(pack.firingKickProfile?.randomKick?'felt-v2':'gunkick-v1')+(pack.firingKickRows?'+rows':'');
      const stockState=kernel.u(pack,stock,{tacticalEffective:true,mode,tunes:{}});
      const kickParams=kickCoefficients(pack,stockState);
      // Camera shake: the ADS row's amplitudes, or the multipliers alone on a weapon with no ADS shake amplitude.
      const shakeForm=shakeSquared(pack,stockState.references,(t,f)=>stockState.value(t,f),'amplitude')>0?'amplitude':'multiplier';
      const otherComponents = s => {
        const aiming=pack.handling.aimingProfiles[s.references.aimingProfileId];
        return {
          camera:norm(s.value('GRecoil_HShake',1),s.value('GRecoil_VShake',1)),
          shake2:shakeSquared(pack,s.references,(t,f)=>s.value(t,f),shakeForm),
          kick:kickScore(kickParams,(target,fallback)=>s.value(target,fallback)),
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
      const raw = (build,tunes,s=kernel.u(pack,build,{tacticalEffective:true,mode,tunes})) => {
        const single=r.firing==='spam';
        const recoil=axis=>single?kernel.j(s.numeric.buckets,`GRecoil_${axis}`,`GRecoil_${axis}_singleorburst`,1):s.value(`GRecoil_${axis}`,1);
        let pattern,diagnostics={pattern_model:patternModel,string_ms:0};
        if(triggerPattern){
          pattern=triggerPattern.score(s);
          diagnostics={pattern_model:patternModel,string_ms:0,pattern_shots:triggerPattern.shots};
        }else if(chartPattern){
          const path=timedRecoil(pack,build,tunes,{mode,firing:r.firing,shot_count:20},{calculate,curves,kernel},{abstractProfile:true,state:s,pointsOnly:true});
          if(path.status!=='modeled')throw Error(`Candidate scoring protocol unavailable: ${path.reason}`);
          const points=recoveredPoints(pack,pack.handling.recoilProfiles[s.references.adsRecoilProfileId],path,recoil('H'),recoil('V'));
          if(points.length!==20)throw Error('Recoil scoring requires 20 source-chart points');
          const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
          const horizontal=Math.max(...xs.map(Math.abs)),vertical=Math.max(...ys)-Math.min(...ys);
          if(!Number.isFinite(horizontal)||!Number.isFinite(vertical))throw Error('Invalid recoil scoring trajectory');
          const [mh,mv]=randomMultiplier(s.references.adsRecoilProfileId);
          const drop=suddenDrop(pack.handling.recoilProfiles[s.references.adsRecoilProfileId],20,path.single)*Math.max(0,recoil('V'));
          const steady=steadyClimb(kickParams,(target,fallback)=>s.value(target,fallback));
          pattern=horizontalPatternLoss(vertical*mv,horizontal*mh,drop*mv)+steady;
          diagnostics={pattern_model:patternModel,string_ms:points.at(-1).time_ms,horizontal_distance:horizontal,
            horizontal_span:Math.max(...xs)-Math.min(...xs),vertical_excursion:vertical,sudden_drop:drop,steady_climb:steady,
            horizontal_multiplier:SIDEWAYS_WEIGHT,pattern_shots:20,random_multiplier:[mh,mv]};
        }else pattern=norm(recoil('H'),recoil('V'));
        return {...diagnostics,pattern,...otherComponents(s)};
      };
      const baseline=raw(stock,{});
      // Perceived recoil (tools/perceived_recoil.mjs): each term squared against the reference scale, the sum divided
      // by its stock value, so stock scores 100.
      // Firing faster than this 20-shot time raises the pattern term; slower fire counts through recovery in the pattern
      // itself. 19 push times of the weapon's own recoil row, or the stock time where it is shorter.
      const pushMs=19000*(pack.handling.recoilProfiles?.[kernel.u(pack,stock,{mode,tacticalEffective:true,tunes:{}}).references.adsRecoilProfileId]?.easeSeconds??Infinity);
      const perceived={patternScale:patternModel==='ads-chart-sideways-v3'?PERCEIVED_REFERENCE.pattern:baseline.pattern,
        stringMs:Math.min(baseline.string_ms,pushMs),stockStringMs:baseline.string_ms,fadeMs:19000*kickFadeSeconds(pack),shakeForm,shakeScale:shakeForm==='amplitude'?PERCEIVED_REFERENCE.shake2:baseline.shake2};
      const weightedSum=components=>perceivedSum(components,weights,perceived);
      const normalizer=weightedSum(baseline);
      if(!(normalizer>0)||!Number.isFinite(normalizer))throw Error('Cannot normalize zero baseline');
      const score=components=>100*weightedSum(components)/normalizer;
      const objectives=c=>[score(c),handlingLoss(c,baseline)];
      return {raw,score,baseline,weights,norm,normVersion,triggerPattern,randomMultiplier,otherComponents,kickCoefficients:kickParams,branchScoring:{raw,score,objectives},solverPlan:{kind:'recoil',chartPattern,triggerPattern:Boolean(triggerPattern),weights,baseline,perceived,normalizer},objectives,
        objectiveNames:['ads_recoil','handling'],allowTargets:true,
        limitations:triggerPattern?[triggerPattern.kind.endsWith('-chart-v3')
          ?'The pattern uses native post-shot displacements for one trigger pull, with sideways recoil counted '+TRIGGER_SIDEWAYS_WEIGHT+' times and no between-trigger recovery.'
          :'The source profile has no usable trigger trace. Pattern scoring uses the native horizontal and vertical recoil multipliers.']:
          chartPattern?['Pattern uses 20 post-shot source-chart points with recovery between shots; angular motion is unverified. When the stock or candidate magazine holds fewer than 20 rounds, the trace is an abstract profile.']:
          [`Legacy recoil multiplier proxy retained: ${mixedFireModes?'selectable attachments can change the firing protocol':basePath?.reason??'source chart runtime unavailable'}. No extra sideways weight applied.`]};
    },
  },
};

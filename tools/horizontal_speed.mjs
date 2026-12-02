// Exact maximum net speed of a piecewise-linear cumulative source-chart path.
export function fastestHorizontalSpeed(points,windowMs=200) {
  if(!(windowMs>0)||!Number.isFinite(windowMs)||points.length<2)throw Error('Invalid horizontal speed window');
  for(let i=0;i<points.length;i++){
    const {x,time_ms}=points[i];
    if(!Number.isFinite(x)||!Number.isFinite(time_ms)||(i&&time_ms<=points[i-1].time_ms)){
      throw Error('Invalid horizontal speed trajectory');
    }
  }
  const count=points.length,first=points[0].time_ms,last=points.at(-1).time_ms-windowMs;
  if(last<first)throw Error('Trajectory shorter than horizontal speed window');
  const position=(time,index)=>{
    const a=points[index],b=points[index+1];
    return a.x+(b.x-a.x)*(time-a.time_ms)/(b.time_ms-a.time_ms);
  };

  // A window extremum lies where either endpoint crosses a shot time.
  // Merge the two ordered breakpoint streams and advance both interpolators.
  let unshifted=0,shifted=0,left=0,right=0,speed=-1,startMs=first;
  while(unshifted<count||shifted<count){
    const a=unshifted<count?points[unshifted].time_ms:Infinity;
    const b=shifted<count?points[shifted].time_ms-windowMs:Infinity;
    const start=Math.min(a,b)||0;
    if(start>last)break;
    if(a===start)unshifted++;
    if(b===start)shifted++;
    if(start<first)continue;
    const end=start+windowMs;
    while(left<count-2&&points[left+1].time_ms<=start)left++;
    while(right<count-2&&points[right+1].time_ms<=end)right++;
    const value=Math.abs(position(end,right)-position(start,left))/(windowMs/1000);
    if(value>speed){speed=value;startMs=start;}
  }
  return {speed,start_ms:startMs,end_ms:startMs+windowMs};
}
export function horizontalSpeedMultiplier(speed) {
  if(!Number.isFinite(speed)||speed<0)throw Error('Invalid horizontal speed');
  return speed>5?10:speed>4?6:speed>3?4:1;
}

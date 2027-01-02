"""Sight ring of one spray by template match; replaces the 'dot' of its solved clip (the red-spot finder follows the laser beam). args: clip first_shot_ms tag"""
import sys,json,subprocess,numpy as np,cv2
cv2.setNumThreads(1); clip,t0,tag=sys.argv[1],float(sys.argv[2]),sys.argv[3]; p=f'.scratch/sim-player/clip/{tag}.json'; s=json.load(open(p)); B=240
fr=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-threads','1','-ss',f'{t0/1000-.3:.4f}','-i',f'E:/Radeon ReLive/Delta Force/Delta Force {clip}.mp4','-t','3.7','-vf',f'fps=60,crop={B}:{B}:{960-B//2}:{540-B//2}','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True).stdout,np.uint8).reshape(-1,B,B,3).astype(np.float32)
red=lambda f:np.clip(f[...,0]-f[...,1:].max(-1),0,60)
yy,xx=np.mgrid[-18:19,-18:19]; rr=np.hypot(xx,yy); first=red(np.median(fr[:12],0)); best=max(((cv2.minMaxLoc(cv2.matchTemplate(first,np.exp(-((rr-R)/1.5)**2).astype(np.float32),cv2.TM_CCOEFF_NORMED))[1],R) for R in np.arange(8,16,.5))); T=np.exp(-((rr-best[1])/1.5)**2).astype(np.float32)
dot,sc=[],[]
for f in fr:
    m=cv2.matchTemplate(red(f),T,cv2.TM_CCOEFF_NORMED); _,v,_,(x,y)=cv2.minMaxLoc(m); q=[x,y]
    if 0<x<m.shape[1]-1 and 0<y<m.shape[0]-1:
        for a,(l,r) in enumerate(((m[y,x-1],m[y,x+1]),(m[y-1,x],m[y+1,x]))): q[a]+=.5*(l-r)/(l+r-2*v)
    dot.append([float(q[0]+18),float(q[1]+18)] if v>.45 else [float('nan')]*2); sc.append(v)
s['dot']=dot; s['tdot']=(np.arange(len(dot))*1000/60-300).tolist(); json.dump(s,open(p.replace(tag,tag+'ring'),'w'))
print(tag,'ring radius %.1f'%best[1],'rest match %.2f'%best[0],'median %.2f'%np.median(sc),'seen in spray %.2f'%np.isfinite(np.array(dot)[18:155,0]).mean())

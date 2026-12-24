import { bed } from './lake-bed.js';

export const waveExpression = `clamp((16.0-max(abs(x+430.0),abs(z-8.0)))/4.0,0.0,1.0)
  * (.4+.1*wind) * (.067*sin(.65*(x+z)-1.85*t)+.032*sin(-.38*x+1.64*z-2.35*t))`;

export const shoreExpression = '20.82 + .72*cos(4.0*a-3.141592653589793) + .22*sin(3.0*a) + .19*cos(7.0*a)';

export function createWater(T, scene, shore, isle) {
  const water = new T.MeshStandardMaterial({roughness:.38, metalness:0, transparent:true});
  const time = {value:0}, breeze = {value:6}, light = {value:new T.Vector3()}, dusk = {value:0};
  water.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{lakeTime:time,breeze,skyTint:{value:scene.fog.color},lightDir:light,dusk,...bed.uniforms,
      shoreMap:{value:shore.texture},shoreOrigin:{value:shore.origin},shoreSize:{value:shore.size}});
    shader.vertexShader = `uniform float lakeTime,breeze;
varying vec3 lakePoint;
float swell(float x,float z,float t,float wind){return ${waveExpression};}
` + shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      lakePoint=(modelMatrix*vec4(position,1.)).xyz;
      transformed.y+=swell(lakePoint.x,lakePoint.z,lakeTime,breeze);
      lakePoint.y+=transformed.y;`);
    shader.fragmentShader = `varying vec3 lakePoint;
uniform float lakeTime,breeze,dusk;
uniform vec3 skyTint,lightDir;
uniform sampler2D shoreMap;
uniform vec2 shoreOrigin,shoreSize;
float bank(vec2 p,vec2 extent){return length(max(abs(p)-extent,0.));}
float hashLake(vec2 cell){
  vec3 q=fract(vec3(cell.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
// Value and spatial derivative of a smooth random field.
vec3 noiseLake(vec2 p){
  vec2 i=floor(p), f=fract(p), u=f*f*(3.-2.*f);
  float a=hashLake(i), b=hashLake(i+vec2(1,0)), c=hashLake(i+vec2(0,1));
  float k=a-b-c+hashLake(i+1.);
  return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,
    6.*f*(1.-f)*(vec2(b-a,c-a)+k*u.yx));
}
${bed.declare}` + shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      vec2 p=lakePoint.xz;
      vec2 isle=p-vec2(${isle[0].toFixed(1)},${(-isle[1]).toFixed(1)});
      float a=atan(isle.y,isle.x);
      float shore=${shoreExpression};
      float edge=min(bank(p+vec2(430.,0.),vec2(7.)),min(bank(p+vec2(277.5,0.),vec2(145.5,3.)),abs(length(isle)-shore)));
      vec2 cell=(vec2(p.x,-p.y)-shoreOrigin)/shoreSize;
      if(all(greaterThan(cell,vec2(0.))) && all(lessThan(cell,vec2(1.)))) edge=min(edge,texture2D(shoreMap,cell).r);
      ${bed.depth}
      float t=lakeTime*(.62+.065*breeze);
      vec2 drift=p+vec2(.47,-.32)*t;
      vec3 gust=noiseLake(drift*.043);
      mat2 turn=mat2(.8,.6,-.6,.8);
      vec2 warped=drift+3.*noiseLake(.16*drift).yz;
      float footprint=max(length(dFdx(p)),length(dFdy(p)));
      vec2 slope=.045*noiseLake(warped*vec2(.8,1.6)).yz
        #if !PHONE_DETAIL
        + .071*(turn*noiseLake((p*turn)*2.7+warped*.22+t*.43).yz)*(1.-smoothstep(.08,.32,footprint))
        + .033*noiseLake(4.8*warped-t*.22).yz*(1.-smoothstep(.04,.18,footprint))
        #endif
        ;
      slope*=mix(.45,1.55,gust.x)*(.7+.06*breeze);

      slope*=1.-.92*smoothstep(.09,1.25,footprint);
      vec3 n=normalize(vec3(slope.x,1.,slope.y));
      vec3 eye=normalize(cameraPosition-lakePoint);
      float shallow=exp(-edge*.48);
      float gravel=noiseLake(p*3.).x;
      diffuseColor.rgb=mix(vec3(.008,.057,.069),vec3(.035,.22,.16)*(.65+.5*gravel),shallow);
      float scum=noiseLake(p*1.9+vec2(t*.16,0)).x;
      float foam=(1.-smoothstep(.04,.17,abs(edge-.46-.35*scum)))*smoothstep(.25,.69,scum);
    `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      normal=normalize(mat3(viewMatrix)*n);`).replace('#include <opaque_fragment>',`
      float fres=.025+.69*pow(1.-max(dot(n,eye),0.),10.);
      float elevation=max(reflect(-eye,n).y,0.);
      vec3 reflection=skyTint*mix(vec3(.56,.70,.78),vec3(.13,.32,.53),smoothstep(.01,.58,elevation));
      float glint=pow(max(dot(n,normalize(lightDir+eye)),0.),180.);
      ${bed.mirror}
      outgoingLight=mix(outgoingLight,reflection,fres)+glint*mix(vec3(.9,.7,.43),vec3(.17,.21,.32),dusk);
      outgoingLight+=dusk*(vec3(.006,.018,.022)+vec3(.58,.24,.054)
        *exp(-length((p-vec2(-424.,sign(p.y)*3.))*vec2(.9,.32)))*(.55+3.*slope.y));
      float wash=noiseLake(p*.84+t*.11).x;
      outgoingLight+=exp(-3.*abs(edge-1.65-.7*wash))*smoothstep(.54,.76,wash)*mix(vec3(.12,.22,.18),vec3(.01,.02,.018),dusk);
      outgoingLight*=mix(.38,1.,smoothstep(.05,.28,edge));
      vec3 froth=foam*mix(vec3(.16,.24,.21),vec3(.025,.044,.05),dusk);
      outgoingLight+=froth;
      diffuseColor.a=smoothstep(.0008,.015,eye.y);
      ${bed.blend}
      #include <opaque_fragment>`);
  };
  // Only the water round the harbour quay has real waves. Seen from afar it is flat like the rest.
  let swell, still;
  for (const [x,z,w,d,segments] of [[-430,8,32,32,32],[-430,8,32,32,1],[-1723,0,2554,6000,1],
    [1293,0,3414,6000,1],[-430,-1504,32,2992,1],[-430,1512,32,2976,1]]) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w,d,segments,segments).rotateX(-Math.PI/2),water);
    mesh.position.set(x,0,z);
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (x === -430 && z === 8) { if (segments > 1) swell = mesh; else still = mesh; }
  }
  function updateWater(t,wind,sun,hours) {
    time.value=t;
    breeze.value=wind;
    light.value.subVectors(sun.position,sun.target.position).normalize();
    dusk.value=hours<6 || hours>=18 ? 1 : 0;
  }
  return {water,updateWater,swell,still};
}

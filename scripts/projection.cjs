function toDegrees(east,north){
  // Inverse transverse Mercator, GRS80, central meridian 121 E.
  const a=6378137, f=1/298.257222101, e=f*(2-f), ep=e/(1-e), k=.9999;
  const mu=north/(a*k*(1-e/4-3*e**2/64-5*e**3/256));
  const q=(1-Math.sqrt(1-e))/(1+Math.sqrt(1-e));
  const p=mu+(3*q/2-27*q**3/32)*Math.sin(2*mu)+(21*q**2/16-55*q**4/32)*Math.sin(4*mu)+151*q**3/96*Math.sin(6*mu)+1097*q**4/512*Math.sin(8*mu);
  const c=Math.cos(p), t=Math.tan(p), T=t*t, C=ep*c*c, U=1-e*Math.sin(p)**2, N=a/Math.sqrt(U), R=a*(1-e)/U**1.5, d=(east-250000)/(N*k);
  const lat=p-N*t/R*(d*d/2-(5+3*T+10*C-4*C*C-9*ep)*d**4/24+(61+90*T+298*C+45*T*T-252*ep-3*C*C)*d**6/720);
  const lon=(d-(1+2*T+C)*d**3/6+(5-2*C+28*T-3*C*C+8*ep+24*T*T)*d**5/120)/c;
  return [121+lon*180/Math.PI,lat*180/Math.PI];
}

module.exports = toDegrees;

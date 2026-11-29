import fs from "fs";
const out = new URL("../public/samples/", import.meta.url).pathname;
let s = 12345;
const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const norm = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*rnd()); };

// sales pipeline
const deals = [
 ["Acme Corp renewal","Negotiation",30000,0.7,"2026-12"],
 ["Globex expansion","Proposal",125000,0.15,"2026-12"],
 ["Initech platform","Qualified",210000,0.1,"2027-01"],
 ["Umbrella analytics","Negotiation",52000,0.55,"2026-12"],
 ["Stark Industries pilot","Discovery",35000,0.1,"2027-01"],
 ["Wayne Enterprises","Proposal",185000,0.15,"2027-02"],
 ["Hooli data migration","Commit",28000,0.9,"2026-12"],
 ["Vandelay imports","Qualified",22000,0.25,"2027-01"],
 ["Soylent Co upsell","Negotiation",41000,0.45,"2026-12"],
 ["Pied Piper seats","Commit",18500,0.95,"2026-12"],
 ["Massive Dynamic","Discovery",220000,0.05,"2027-02"],
 ["Tyrell Corp","Proposal",96000,0.15,"2027-01"],
 ["Cyberdyne support","Qualified",28000,0.3,"2027-01"],
 ["Wonka Industries","Negotiation",55000,0.35,"2026-12"],
 ["Gringotts compliance","Proposal",142000,0.15,"2027-02"],
 ["Oscorp research","Discovery",80000,0.05,"2027-02"],
 ["Aperture Science","Commit",24000,0.9,"2026-12"],
 ["Monarch Solutions","Qualified",15000,0.35,"2027-01"],
 ["Nakatomi Trading","Proposal",67000,0.25,"2027-01"],
 ["Blue Sun logistics","Negotiation",112000,0.15,"2027-01"],
 ["Dunder Mifflin","Commit",16500,0.85,"2026-12"],
 ["Prestige Worldwide","Discovery",45000,0.15,"2027-02"],
 ["Sterling Cooper","Qualified",58000,0.25,"2027-01"],
 ["Rekall Inc","Proposal",39000,0.45,"2027-02"],
];
const ev = deals.reduce((a,d)=>a+d[2]*d[3],0);
console.log("sales EV", ev, "total", deals.reduce((a,d)=>a+d[2],0));
fs.writeFileSync(out+"sales_pipeline.csv", "deal,stage,amount,win_probability,close_month\n"+deals.map(d=>d.join(",")).join("\n")+"\n");

// project
const tasks = [
 ["Requirements workshop","Priya",3,5,9],["Architecture design","Marcus",4,6,12],["Data model","Marcus",3,5,8],
 ["Auth & permissions","Lena",5,8,15],["API endpoints","Lena",8,12,22],["Frontend shell","Tomás",5,7,12],
 ["Dashboard views","Tomás",7,10,18],["Reporting module","Priya",6,9,16],["Integrations","Aisha",8,13,24],
 ["Data migration","Aisha",4,7,14],["Performance tuning","Marcus",3,5,12],["QA test cycle","Jun",6,9,16],
 ["Security review","Jun",2,4,10],["Documentation","Priya",3,4,7],["Launch & handover","Lena",2,6,11],
];
console.log("project ML", tasks.reduce((a,t)=>a+t[3],0), "pert mean", tasks.reduce((a,t)=>a+(t[2]+4*t[3]+t[4])/6,0));
fs.writeFileSync(out+"project_estimates.csv","task,owner,optimistic_days,most_likely_days,pessimistic_days\n"+tasks.map(t=>t.join(",")).join("\n")+"\n");

// financials
let rows=[];
for (let i=0;i<36;i++){
  const y=2023+Math.floor(i/12), m=i%12+1;
  const season = 1+0.04*Math.sin((m-3)/12*2*Math.PI);
  let rev = (190000 + i*3500)*season*(1+0.045*norm());
  if (i===20) rev*=1.12; // one-off big month
  rev = Math.round(rev/100)*100;
  const ratio = Math.min(0.85,Math.max(0.70, 0.78+0.025*norm()));
  const exp = Math.round(rev*ratio/100)*100;
  const nc = Math.max(5, Math.round(rev/7000 + 4*norm()));
  rows.push([`${y}-${String(m).padStart(2,"0")}`,rev,exp,nc]);
}
console.log("rev range", Math.min(...rows.map(r=>r[1])), Math.max(...rows.map(r=>r[1])), "profit last12", rows.slice(24).reduce((a,r)=>a+r[1]-r[2],0));
fs.writeFileSync(out+"monthly_financials.csv","month,revenue,expenses,new_customers\n"+rows.map(r=>r.join(",")).join("\n")+"\n");

// inventory
rows=[]; const start=Date.UTC(2026,5,1);
for(let i=0;i<120;i++){
  const d=new Date(start+i*86400000).toISOString().slice(0,10);
  const dow=new Date(start+i*86400000).getUTCDay();
  let u = Math.round(Math.exp(Math.log(59)+0.38*norm())*(dow===0||dow===6?0.85:1.05));
  if (i===47) u=168; if (i===88) u=141;
  let lt = Math.round(14+1.2*norm()); lt=Math.max(12,Math.min(16,lt));
  if (rnd()<0.05) lt = 20+Math.floor(rnd()*5);
  rows.push([d,u,lt]);
}
const um=rows.reduce((a,r)=>a+r[1],0)/120, lm=rows.reduce((a,r)=>a+r[2],0)/120;
console.log("units mean",um,"lt mean",lm,"lt>=20",rows.filter(r=>r[2]>=20).length, "demand*lt", um*lm);
fs.writeFileSync(out+"inventory_demand.csv","date,units_demanded,lead_time_days\n"+rows.map(r=>r.join(",")).join("\n")+"\n");

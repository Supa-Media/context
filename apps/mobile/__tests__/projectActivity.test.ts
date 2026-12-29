import { expect, test } from "@jest/globals";
import { activityOf, stepTime } from "../features/console/files/folderPage/projects/projectActivity";
import type { FolderItem } from "../features/console/files/folderPage/model";

const item = { path: "projects/menu", kind:"folder",status:"in progress" } as FolderItem;
const start = "2026-12-28T17:00:00Z";
const now = Date.parse(start) + 20 * 60000;
const row = {step:"Build",active:true,estimate:10,at:start};
const run = {task:item.path+"/about.md",state:"working" as const,lastProgressAt:now,endedAt:null};
test("only work on this project counts and old reports expire",()=>{
  expect(activityOf(item,undefined,now)).toBe("Unknown");
  expect(activityOf(item,{at:now,threads:[run]},now)).toBe("Working");
  expect(activityOf(item,{at:now,threads:[{...run,task:"projects/menu-2/about.md"}]},now)).toBe("Idle");
  expect(activityOf(item,{at:now,threads:[{...run,lastProgressAt:now-301000}]},now)).toBe("Quiet");
  expect(activityOf(item,{at:now,threads:[{...run,task:null}]},now)).toBe("Unknown");
  expect(activityOf(item,{at:now-61000,threads:[run]},now)).toBe("Unknown");
  expect(activityOf(item,{at:now,threads:[{...run,endedAt:now}]},now)).toBe("Idle");
});
test("step time is elapsed, strictly above 2x, with no imputed starts or estimates",()=>{
  expect(stepTime([row],now)).toMatchObject({ratio:2,over:false,label:"20m / 10m"});
  expect(stepTime([row],now+1)?.over).toBe(true);
  for(const change of [{active:false},{at:"2026-12-28"},{estimate:0},{at:"2027-01-01T00:00:00Z"}])
    expect(stepTime([{...row,...change}],now)).toMatchObject({ratio:null,over:false});
  expect(stepTime([row,{...row,step:"QA",estimate:5}],now)).toMatchObject({step:"QA",over:true,ratio:4});
});
test("reads Eastern time and stamps newly activated scoped steps",()=>{
  expect(stepTime([{...row,at:"2026-12-28 12:00 PM ET"}],now)?.ratio).toBe(2);
  const {parseLifecycle,startLifecycle}=require("../features/console/files/folderPage/projects/lifecycle");
  expect(parseLifecycle(startLifecycle("id,step,estimate_min\na,Build,10"))[0].at).toMatch(/T.*Z$/);
});
test("Eastern daylight transition and rounding never hide the overrun",()=>{
  const spring = {...row,at:"2026-03-08 3:30 AM ET"};
  expect(stepTime([spring],Date.parse("2026-03-08T07:50:01Z"))?.label).toBe(">20m / 10m");
});

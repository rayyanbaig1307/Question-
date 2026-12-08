import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import pg from 'pg';
import { initializeDatabase, seedUsers, asUser, friend } from './local-db.mjs';
import { postgresBin, exe, assertNotRoot } from '../support/native-tools.mjs';

// Real PostgreSQL 16, listening ONLY on loopback. Everything, including the
// cluster's files, is created in this chat's work folder. Pushes remain local.
const repo=fileURLToPath(new URL('../../',import.meta.url));
assertNotRoot();
const native=postgresBin(repo);
const root=resolve(process.env.QA_NATIVE_ROOT??resolve(repo,'.qa'),`native-pg-${Date.now()}`);
await mkdir(root,{recursive:true});
const output=resolve(process.env.QA_CONCURRENCY_OUTPUT??resolve(root,'concurrency-results.json'));
const port=await new Promise((res,rej)=>{const s=createServer();s.once('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});
const run=(exe,args)=>new Promise((res,rej)=>{
  const p=spawn(resolve(native,exe),args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let out='';
  p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>out+=x);p.once('error',rej);
  p.once('close',code=>code===0?res(out):rej(new Error(`${exe} failed ${code}: ${out}`)));
});
let server;const reports=[];let pools=[];
try {
  await run(exe('initdb'),['-D',resolve(root,'cluster'),'-U','postgres','--auth=trust','--locale=C','--encoding=UTF8','--no-instructions']);
  let log='';
  server=spawn(resolve(native,exe('postgres')),['-D',resolve(root,'cluster'),'-h','127.0.0.1','-p',String(port),'-c','fsync=off','-c','max_connections=100'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',x=>log+=x);server.stderr.on('data',x=>log+=x);
  const config={host:'127.0.0.1',port,user:'postgres',database:'postgres',max:64,connectionTimeoutMillis:10000,statement_timeout:15000};
  let admin;
  for(let i=0;i<100;i++){
    try {admin=new pg.Client(config);await admin.connect();break;}
    catch {await admin?.end().catch(()=>{});admin=null;await new Promise(r=>setTimeout(r,100));}
  }
  if(!admin)throw new Error(`Local PostgreSQL did not start: ${log}`);
  console.log((await admin.query('select version() as version')).rows[0].version);
  for(const includeFixes of [false,true]){
    const name=includeFixes?'qa_fixed':'qa_original';await admin.query(`create database ${name}`);
    const pool=new pg.Pool({...config,database:name});pools.push(pool);
    const db={query:(...args)=>pool.query(...args),exec:sql=>pool.query(sql),close:async()=>{},transaction:async fn=>{
      const client=await pool.connect();
      try {await client.query('begin');const value=await fn({query:(...a)=>client.query(...a),exec:q=>client.query(q)});await client.query('commit');return value;}
      catch(error){await client.query('rollback');throw error;}finally{client.release();}
    }};
    await initializeDatabase(db,{includeFixes});const users=await seedUsers(db,50);
    // QA_ONLY=<words>: run only the checks whose name has those words (the database is still built in full).
    const check=async(label,fn)=>{if(process.env.QA_ONLY&&!label.includes(process.env.QA_ONLY))return;try{const detail=await fn();reports.push({environment:name,test:label,passed:true,detail});console.log(`PASS ${name}: ${label} ${JSON.stringify(detail)}`);}catch(error){reports.push({environment:name,test:label,passed:false,error:error.message});console.log(`FAIL ${name}: ${label} ${error.message}`);}};
    const own=(i,sql,params=[])=>asUser(db,users[i],tx=>tx.query(sql,params));
    await db.exec(`create function private.qa_pause_insert() returns trigger language plpgsql as $$ begin perform pg_sleep(0.1); return new; end; $$;`);
    const pause=async(table,on)=>db.exec(on?`create trigger zz_qa_pause before insert on ${table} for each row execute function private.qa_pause_insert()`:`drop trigger zz_qa_pause on ${table}`);
    // Deliberate local scheduling delays widen real check-then-write races.
    await check('32 concurrent votes retain the exact aggregate',async()=>{
      const idea=(await own(0,"insert into dare_ideas(user_id,text) values($1,'Wear a silly hat today') returning id",[users[0]])).rows[0].id;
      await pause('dare_votes',true);
      const all=await Promise.allSettled(users.slice(1,33).map((id,i)=>own(i+1,'insert into dare_votes(idea_id,user_id) values($1,$2)',[idea,id])));
      await pause('dare_votes',false);
      const rows=(await db.query('select votes,(select count(*)::int from dare_votes where idea_id=$1) as actual from dare_ideas where id=$1',[idea])).rows[0];
      assert.equal(rows.votes,rows.actual);assert.equal(rows.actual,32);assert.equal(all.filter(x=>x.status==='rejected').length,0);return rows;
    });
    await check('Parallel hit ups cannot exceed ten per day',async()=>{
      for(let i=0;i<13;i++)await own(i,"select set_birthday((current_date-interval '25 years')::date)");
      for(let i=1;i<=9;i++)await own(0,'select hit_up($1)',[users[i]]);
      await pause('hit_ups',true);
      const all=await Promise.allSettled([own(0,'select hit_up($1)',[users[10]]),own(0,'select hit_up($1)',[users[11]])]);
      await pause('hit_ups',false);
      const count=(await db.query('select count(*)::int as count from hit_ups where from_user=$1',[users[0]])).rows[0].count;
      assert.equal(count,10);assert.equal(all.filter(x=>x.status==='fulfilled').length,1);return {count};
    });
    await check('Parallel group additions cannot exceed twelve people',async()=>{
      for(let i=1;i<13;i++)await friend(db,users[13],users[i]);
      const grp=(await own(13,"select create_peek_group('QA race',$1::uuid[],current_date) as id",[users.slice(1,11)])).rows[0].id;
      await pause('peek_group_members',true);
      await Promise.allSettled([own(13,'select add_to_peek_group($1,$2::uuid[],current_date)',[grp,[users[11]]]),own(13,'select add_to_peek_group($1,$2::uuid[],current_date)',[grp,[users[12]]])]);
      await pause('peek_group_members',false);
      const count=(await db.query('select count(*)::int as count from peek_group_members where group_id=$1',[grp])).rows[0].count;
      assert.equal(count,12);return {count};
    });
    await check('Parallel nudges send only one notice per cooldown',async()=>{
      await friend(db,users[14],users[15]);
      const grp=(await own(14,"select create_peek_group('QA nudge',$1::uuid[],current_date) as id",[[users[15]]])).rows[0].id;
      await pause('nudges',true);
      await Promise.allSettled(Array.from({length:8},()=>own(14,'select nudge_group_member($1,$2,current_date)',[grp,users[15]])));
      await pause('nudges',false);
      const count=(await db.query('select count(*)::int as count from nudges where group_id=$1',[grp])).rows[0].count;
      assert.equal(count,1);return {count};
    });
    await check('Parallel hit-back responses create one introduction',async()=>{
      for(const i of [16,17])await own(i,"select set_birthday((current_date-interval '25 years')::date)");
      await own(16,"select hit_up($1,'one hello')",[users[17]]);
      const hit=(await db.query('select id from hit_ups where from_user=$1',[users[16]])).rows[0].id;
      // Hold the row from another independent session while both callers read
      // the pending status, then release them into their writes together.
      const lock=await pool.connect();await lock.query('begin');await lock.query('select id from hit_ups where id=$1 for update',[hit]);
      const work=[own(17,'select respond_hit_up($1,true)',[hit]),own(17,'select respond_hit_up($1,true)',[hit])];
      await new Promise(r=>setTimeout(r,200));await lock.query('commit');lock.release();
      await Promise.allSettled(work);
      const count=(await db.query('select count(*)::int as count from messages where sender_id=$1 and recipient_id=$2',[users[16],users[17]])).rows[0].count;
      assert.equal(count,1);return {count};
    });
    await check('Simultaneous reciprocal hit ups connect immediately',async()=>{
      for(const i of [20,21])await own(i,"select set_birthday((current_date-interval '25 years')::date)");
      await pause('hit_ups',true);
      await Promise.allSettled([own(20,"select hit_up($1,'hello A')",[users[21]]),own(21,"select hit_up($1,'hello B')",[users[20]])]);
      await pause('hit_ups',false);
      const count=(await db.query("select count(*)::int as count from friendships where status='accepted' and least(requester_id,addressee_id)=least($1::uuid,$2::uuid) and greatest(requester_id,addressee_id)=greatest($1::uuid,$2::uuid)",[users[20],users[21]])).rows[0].count;
      assert.equal(count,1);return {count};
    });
    await check('Mixed hit-back entry points cannot duplicate introductions',async()=>{
      for(const i of [28,29])await own(i,"select set_birthday((current_date-interval '25 years')::date)");
      await own(28,"select hit_up($1,'mixed hello')",[users[29]]);
      const hit=(await db.query('select id from hit_ups where from_user=$1',[users[28]])).rows[0].id;
      const lock=await pool.connect();await lock.query('begin');await lock.query('select id from hit_ups where id=$1 for update',[hit]);
      const work=[own(29,'select respond_hit_up($1,true)',[hit]),own(29,'select hit_up($1)',[users[28]])];
      await new Promise(r=>setTimeout(r,200));await lock.query('commit');lock.release();
      await Promise.allSettled(work);
      const count=(await db.query('select count(*)::int as count from messages where sender_id=$1 and recipient_id=$2',[users[28],users[29]])).rows[0].count;
      assert.equal(count,1);return {count};
    });
    await check('Parallel dare suggestions respect one per day',async()=>{
      await pause('dare_ideas',true);
      await Promise.allSettled([own(22,"insert into dare_ideas(user_id,text) values($1,'Wear a silly hat today')",[users[22]]),own(22,"insert into dare_ideas(user_id,text) values($1,'Wear another silly hat')",[users[22]])]);
      await pause('dare_ideas',false);
      const count=(await db.query('select count(*)::int as count from dare_ideas where user_id=$1',[users[22]])).rows[0].count;
      assert.equal(count,1);return {count};
    });
    await check('Parallel forfeit payments create exactly one post',async()=>{
      const n=(await db.query("insert into dare_nominations(dare_day,from_user,to_user,expires_at) values(current_date-1,$1,$2,now()-interval '1 hour') returning id",[users[24],users[25]])).rows[0].id;
      const f=(await own(24,"select give_forfeit($1,'mustache') as id",[n])).rows[0].id;
      await pause('posts',true);
      await Promise.allSettled([own(25,'insert into posts(user_id,media_path,forfeit_id) values($1,$2,$3)',[users[25],`${users[25]}/posts/race-a.jpg`,f]),own(25,'insert into posts(user_id,media_path,forfeit_id) values($1,$2,$3)',[users[25],`${users[25]}/posts/race-b.jpg`,f])]);
      await pause('posts',false);
      const count=(await db.query('select count(*)::int as count from posts where forfeit_id=$1',[f])).rows[0].count;
      assert.equal(count,1);return {count};
    });
    await check('Simultaneous OAuth users with the same name all get unique profiles',async()=>{
      await pause('profiles',true);
      const all=await Promise.allSettled(Array.from({length:16},(_,i)=>db.query("insert into auth.users(id,raw_user_meta_data,raw_app_meta_data) values(gen_random_uuid(),$1,$2)",[{full_name:'Common QA Name'},{provider:'google'}])));
      await pause('profiles',false);
      const count=all.filter(row=>row.status==='fulfilled').length;
      assert.equal(count,16);return {count};
    });
    const expiredStory=async()=>{
      const path=`${users[35]}/stories/race-${Date.now()}-${Math.random()}.jpg`;
      await own(35,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      const id=(await own(35,'insert into stories(user_id,media_path) values($1,$2) returning id',[users[35],path])).rows[0].id;
      await db.query("update stories set expires_at=now()-interval '8 days' where id=$1",[id]);
      await asUser(db,null,tx=>tx.query(includeFixes?'select * from claim_media_cleanup(1000)':'select * from media_cleanup_candidates(1000)'),'service_role');
      return {id,path};
    };
    await check('A concurrent report wins before cleanup metadata deletion',async()=>{
      // Review DB-1: only someone who could see the story may report it, so the reporter is a friend.
      await friend(db,users[35],users[36]);
      const s=await expiredStory();
      const reporter=await pool.connect();await reporter.query('begin');await reporter.query('set local role authenticated');
      await reporter.query("select set_config('request.jwt.claim.sub',$1,true)",[users[36]]);
      await reporter.query("insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'story',$3,'spam')",[users[36],users[35],s.id]);
      const deletion=asUser(db,null,tx=>tx.query("delete from storage.objects where bucket_id='media' and name=$1",[s.path]),'service_role');
      await new Promise(r=>setTimeout(r,100));await reporter.query('commit');reporter.release();await deletion.catch(()=>{});
      const count=(await db.query('select count(*)::int as n from storage.objects where name=$1',[s.path])).rows[0].n;
      assert.equal(count,1);return {count};
    });
    await check('A concurrent Keep wins before cleanup metadata deletion',async()=>{
      const s=await expiredStory();
      const writer=await pool.connect();await writer.query('begin');await writer.query('set local role authenticated');
      await writer.query("select set_config('request.jwt.claim.sub',$1,true)",[users[35]]);
      await writer.query("insert into keeps(user_id,media_path,media_type) values($1,$2,'photo')",[users[35],s.path]);
      const deletion=asUser(db,null,tx=>tx.query("delete from storage.objects where bucket_id='media' and name=$1",[s.path]),'service_role');
      await new Promise(r=>setTimeout(r,100));await writer.query('commit');writer.release();await deletion.catch(()=>{});
      const count=(await db.query('select count(*)::int as n from storage.objects where name=$1',[s.path])).rows[0].n;
      assert.equal(count,1);return {count};
    });
    await check('A reference after logical cleanup cannot resurrect a deleted path',async()=>{
      const s=await expiredStory();const deleter=await pool.connect();await deleter.query('begin');
      await deleter.query("delete from storage.objects where bucket_id='media' and name=$1",[s.path]);
      const reference=own(35,"insert into keeps(user_id,media_path,media_type) values($1,$2,'photo')",[users[35],s.path]);
      const result=reference.then(()=>true,()=>false);
      await new Promise(r=>setTimeout(r,100));await deleter.query('commit');deleter.release();
      const inserted=await result;assert.equal(inserted,false);return {inserted};
    });
    await check('Reentrant scheduled drop reminders queue at most once',async()=>{
      const offset=(await db.query("select o from generate_series(-720,840)o where extract(hour from((now() at time zone 'utc')+make_interval(mins=>o)))::int*60+extract(minute from((now() at time zone 'utc')+make_interval(mins=>o)))::int=private.drop_minute(((now() at time zone 'utc')+make_interval(mins=>o))::date) limit 1")).rows[0].o;
      const token='ExponentPushToken[qa-native-reminder]';
      await db.query("insert into push_tokens(token,user_id,platform,utc_offset_minutes,updated_at) values($1,$2,'ios',$3,now()-interval '10 days')",[token,users[40],offset]);
      await pause('private.drop_reminders_sent',true);
      await Promise.all([db.query('select private.send_drop_reminders()'),db.query('select private.send_drop_reminders()')]);
      await pause('private.drop_reminders_sent',false);
      const count=(await db.query("select count(*)::int as n from net.sent where body->0->>'to'=$1",[token])).rows[0].n;
      assert.equal(count,1);return {count};
    });
    await check('A replacement upload cannot race an unclaimed physical cleanup path',async()=>{
      const path=`${users[38]}/snaps/replacement-race.jpg`;
      await own(38,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      const deleter=await pool.connect();await deleter.query('begin');await deleter.query("delete from storage.objects where bucket_id='media' and name=$1",[path]);
      const replacement=own(38,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]).then(()=>true,()=>false);
      await new Promise(r=>setTimeout(r,100));await deleter.query('commit');deleter.release();
      const inserted=await replacement;assert.equal(inserted,false);return {inserted};
    });
    await check('A report preserves evidence across concurrent author content deletion',async()=>{
      const path=`${users[45]}/posts/reported-author-delete.jpg`;
      await own(45,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      const id=(await own(45,'insert into posts(user_id,media_path) values($1,$2) returning id',[users[45],path])).rows[0].id;
      const reporter=await pool.connect();await reporter.query('begin');await reporter.query('set local role authenticated');
      await reporter.query("select set_config('request.jwt.claim.sub',$1,true)",[users[46]]);
      await reporter.query("insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'post',$3,'spam')",[users[46],users[45],id]);
      const deletion=(async()=>{await own(45,'delete from posts where id=$1',[id]);await own(45,"delete from storage.objects where bucket_id='media' and name=$1",[path]);})().then(()=>true,()=>false);
      await new Promise(r=>setTimeout(r,100));await reporter.query('commit');reporter.release();await deletion;
      const count=(await db.query('select count(*)::int as n from storage.objects where name=$1',[path])).rows[0].n;
      assert.equal(count,1);return {count};
    });
    // Review DB-1: a report racing the author's own delete keeps the evidence, and the author
    // sees the same result as without a report (no error). Then a dismissal lets the daily cleanup remove it.
    const asApp=async(client,i)=>{await client.query('begin');await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[users[i]]);};
    if(includeFixes)await check('A report racing the author delete keeps evidence quietly; dismissal releases it to cleanup',async()=>{
      const path=`${users[41]}/posts/race-deferred-${Date.now()}.jpg`;
      await own(41,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      const id=(await own(41,'insert into posts(user_id,media_path) values($1,$2) returning id',[users[41],path])).rows[0].id;
      const reporter=await pool.connect();await asApp(reporter,42);
      const report=(await reporter.query("insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'post',$3,'spam') returning id",[users[42],users[41],id])).rows[0].id;
      const deletion=(async()=>{await own(41,'delete from posts where id=$1',[id]);await own(41,"delete from storage.objects where bucket_id='media' and name=$1",[path]);return 'ok';})().catch(e=>e.message);
      await new Promise(r=>setTimeout(r,150));await reporter.query('commit');reporter.release();
      const author=await deletion;assert.equal(author,'ok');
      assert.equal((await db.query('select count(*)::int as n from storage.objects where name=$1',[path])).rows[0].n,1);
      assert.equal((await db.query('select count(*)::int as n from private.media_deferred_deletions where object_name=$1',[path])).rows[0].n,1);
      const service=sql=>asUser(db,null,tx=>tx.query(sql),'service_role');
      assert.ok(!(await service('select name from claim_media_cleanup(1000)')).rows.some(r=>r.name===path));
      await db.query("update reports set status='dismissed' where id=$1",[report]);
      assert.ok((await service('select name from claim_media_cleanup(1000)')).rows.some(r=>r.name===path));
      await asUser(db,null,tx=>tx.query("delete from storage.objects where bucket_id='media' and name=$1",[path]),'service_role');
      const left=(await db.query('select count(*)::int as n from storage.objects where name=$1',[path])).rows[0].n;
      assert.equal(left,0);return {author,left};
    });
    if(includeFixes)await check('A report that loses the race to the author delete saves no evidence',async()=>{
      const path=`${users[43]}/posts/race-gone-${Date.now()}.jpg`;
      await own(43,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      const id=(await own(43,'insert into posts(user_id,media_path) values($1,$2) returning id',[users[43],path])).rows[0].id;
      const author=await pool.connect();await asApp(author,43);
      await author.query('delete from posts where id=$1',[id]);
      const report=own(44,"insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'post',$3,'spam')",[users[44],users[43],id]).then(()=>'saved',e=>e.message);
      await new Promise(r=>setTimeout(r,150));
      await author.query("delete from storage.objects where bucket_id='media' and name=$1",[path]);await author.query('commit');author.release();
      const result=await report;
      const evidence=(await db.query('select count(*)::int as n from private.report_media_evidence where object_name=$1',[path])).rows[0].n;
      // An app user's delete always waits for the daily cleanup (reported or not), so run it.
      const service=sql=>asUser(db,null,tx=>tx.query(sql),'service_role');
      const names=(await service('select name from claim_media_cleanup(1000)')).rows.map(r=>r.name);
      assert.ok(names.includes(path),'the daily cleanup must pick the file up');
      await asUser(db,null,tx=>tx.query("delete from storage.objects where bucket_id='media' and name=$1",[path]),'service_role');
      const left=(await db.query('select count(*)::int as n from storage.objects where name=$1',[path])).rows[0].n;
      assert.equal(evidence,0);assert.equal(left,0);return {result,evidence,left};
    });
    if(includeFixes)await check('A report racing the daily cleanup of a file the sender already deleted keeps the evidence',async()=>{
      await friend(db,users[47],users[48]);
      const path=`${users[47]}/snaps/race-daily-${Date.now()}.jpg`;
      await own(47,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      const id=(await own(47,"insert into messages(sender_id,recipient_id,kind,media_path) values($1,$2,'snap',$3) returning id",[users[47],users[48],path])).rows[0].id;
      // Opened two days ago: the sender's app tidies the file away; it waits for the daily cleanup.
      await db.query("update messages set opened_at=now()-interval '2 days' where id=$1",[id]);
      const sender=await own(47,"delete from storage.objects where bucket_id='media' and name=$1 returning name",[path]);
      assert.equal(sender.rows.length,0);
      const service=sql=>asUser(db,null,tx=>tx.query(sql),'service_role');
      assert.ok((await service('select name from claim_media_cleanup(1000)')).rows.some(r=>r.name===path));
      // The recipient reports the peek while the cleanup is deleting the file.
      const reporter=await pool.connect();await asApp(reporter,48);
      await reporter.query("insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'message',$3,'spam')",[users[48],users[47],id]);
      const deletion=asUser(db,null,tx=>tx.query("delete from storage.objects where bucket_id='media' and name=$1",[path]),'service_role').then(()=>'deleted',e=>e.message);
      await new Promise(r=>setTimeout(r,150));await reporter.query('commit');reporter.release();
      const cleanup=await deletion;
      const left=(await db.query('select count(*)::int as n from storage.objects where name=$1',[path])).rows[0].n;
      const evidence=(await db.query('select count(*)::int as n from private.report_media_evidence where object_name=$1',[path])).rows[0].n;
      assert.equal(left,1);assert.equal(evidence,1);
      // The sender still sees it as deleted.
      assert.equal((await own(47,"select count(*)::int as n from storage.objects where name=$1",[path])).rows[0].n,0);
      return {cleanup,left,evidence};
    });
    if(includeFixes)await check('100 simultaneous auth reservations permit exactly eight',async()=>{
      const all=await Promise.all(Array.from({length:100},()=>asUser(db,null,tx=>tx.query("select reserve_username_auth_attempt('fail','parallel-native',8,15) as ok"),'service_role')));
      const count=all.filter(r=>r.rows[0].ok).length;assert.equal(count,8);return {count};
    });
    // The same steps as the username-auth helper: reserve the name+address, name and address counters in
    // order (giving back what was taken if one is full), then give everything back after a correct login.
    const authTry=async(username,address,correct)=>{
      const id=crypto.randomUUID();const serve=(sql,p)=>asUser(db,null,tx=>tx.query(sql,p),'service_role');
      for(const [key,max] of [[`pair:${username}@${address}`,8],[`user:${username}`,40],[`ip:${address}`,30]]){
        const ok=(await serve('select public.reserve_username_auth_attempt($1,$2,$3,$4,$5) as ok',['fail',key,max,15,id])).rows[0].ok;
        if(!ok){await serve('select public.refund_username_auth_attempt($1)',[id]);return 'limited';}
      }
      if(correct){await serve('select public.refund_username_auth_attempt($1)',[id]);return 'ok';}
      return 'wrong';
    };
    const authRows=async key=>(await db.query('select count(*)::int as n from public.username_auth_log where key=$1',[key])).rows[0].n;
    if(includeFixes)await check('Parallel correct username logins never use up the wrong-password allowance',async()=>{
      const all=await Promise.all(Array.from({length:60},()=>authTry('para_ok','198.51.100.10',true)));
      const ok=all.filter(r=>r==='ok').length;
      // Correct logins in flight at the same moment may briefly be told to wait, but none stay counted.
      assert.ok(ok>=8,`only ${ok} correct logins got through`);
      for(const key of ['pair:para_ok@198.51.100.10','user:para_ok','ip:198.51.100.10'])assert.equal(await authRows(key),0,key);
      const wrong=[];for(let i=0;i<10;i++)wrong.push(await authTry('para_ok','198.51.100.10',false));
      assert.equal(wrong.filter(r=>r==='wrong').length,8);return {ok,limited:all.length-ok,wrongAfter:8};
    });
    if(includeFixes)await check('Parallel wrong username logins stay capped at 8 per name and address while correct ones run',async()=>{
      const all=await Promise.all([
        ...Array.from({length:100},()=>authTry('para_mix','203.0.113.20',false).then(r=>['wrong',r])),
        ...Array.from({length:40},()=>authTry('para_mix','203.0.113.20',true).then(r=>['right',r])),
      ]);
      const wrong=all.filter(([k,r])=>k==='wrong'&&r==='wrong').length;
      assert.ok(wrong<=8,`${wrong} wrong guesses were checked`);
      assert.equal(await authRows('pair:para_mix@203.0.113.20'),wrong);
      // Whatever got through, the counter never goes past 8 afterwards.
      const more=[];for(let i=0;i<10;i++)more.push(await authTry('para_mix','203.0.113.20',false));
      assert.equal(wrong+more.filter(r=>r==='wrong').length,8);
      return {wrongChecked:wrong,correctOk:all.filter(([k,r])=>k==='right'&&r==='ok').length};
    });
    if(includeFixes)await check('Parallel wrong username logins from many addresses stop at 40 per name',async()=>{
      const all=await Promise.all(Array.from({length:10},(_,a)=>Array.from({length:12},()=>authTry('para_many',`192.0.2.${a+1}`,false))).flat());
      const wrong=all.filter(r=>r==='wrong').length;
      assert.ok(wrong<=40,`${wrong} wrong guesses were checked`);
      for(let a=1;a<=10;a++)assert.ok(await authRows(`pair:para_many@192.0.2.${a}`)<=8);
      assert.equal(await authRows('user:para_many'),wrong);return {wrongChecked:wrong};
    });
    // Review DB-2: each file name has its own lock row. Big deletes must fit in PostgreSQL's
    // lock table, must not get stuck in a circle with people posting at the same time, and
    // must not make people using other files wait.
    const freshUsers=async(label,n)=>{
      const ids=Array.from({length:n},()=>crypto.randomUUID());
      for(const [i,id] of ids.entries())await db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2)',[id,{username:`${label}_${i}`.slice(0,20)}]);
      return ids;
    };
    const heavyAccount=async(label,count)=>{
      const [id,mate]=await freshUsers(label,2);await friend(db,id,mate);
      // Unopened peeks, so the daily cleanup running in the race below has no old peeks to look through.
      await db.query(`insert into messages(sender_id,recipient_id,kind,media_path,media_type)
        select $1::uuid,$2::uuid,'snap',$1::text||'/snaps/'||gen_random_uuid()||'.jpg','photo'
          from generate_series(1,$3::int)`,[id,mate,count]);
      return id;
    };
    const as=(id,sql,params=[])=>asUser(db,id,tx=>tx.query(sql,params));
    if(includeFixes)await check('Deleting an account with 25,000 peeks fits in the lock table',async()=>{
      const id=await heavyAccount('dbtwo_big',25000);const started=Date.now();
      await db.query('delete from auth.users where id=$1',[id]);
      const left=(await db.query('select count(*)::int as n from messages where sender_id=$1 or recipient_id=$1',[id])).rows[0].n;
      assert.equal(left,0);return {peeks:25000,ms:Date.now()-started};
    });
    if(includeFixes)await check('Heavy account deletions racing posts, reports and file deletes finish without deadlocks',async()=>{
      const rounds=[];
      for(let round=0;round<3;round++){
        const heavy=await heavyAccount(`dbtwo_r${round}`,8000);const second=await heavyAccount(`dbtwo_s${round}`,4000);
        const people=await freshUsers(`dbtwo_p${round}`,24);
        for(let i=1;i<people.length;i++)await friend(db,people[0],people[i]);
        // Posts to report: four files each (photo, poster, overlay, blurry preview).
        const upload=async(owner,name,folder='posts')=>{const path=`${owner}/${folder}/${name}-${crypto.randomUUID()}.jpg`;await as(owner,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);return path;};
        const fourFilePost=async owner=>{
          const files=[];for(const part of ['m','p','o'])files.push(await upload(owner,part));files.push(await upload(owner,'b','blurs'));
          return (await as(owner,'insert into posts(user_id,media_path,poster_path,overlay_path,blur_path) values($1,$2,$3,$4,$5) returning id',[owner,...files])).rows[0].id;
        };
        const targets=[];for(let i=0;i<8;i++)targets.push(await fourFilePost(people[0]));
        const spare=[];for(let i=16;i<24;i++){const files=[];for(let k=0;k<4;k++)files.push(await upload(people[i],`spare${k}`));spare.push([people[i],files]);}
        // Each step reports 'ok' or what went wrong and how long it took.
        const t0=Date.now();const timed=(label,run)=>run.then(()=>'ok',e=>`${label}: ${e.message} after ${Date.now()-t0}ms`);
        const deletions=[heavy,second].map((id,i)=>timed(`account delete ${i}`,db.query('delete from auth.users where id=$1',[id])));
        await new Promise(r=>setTimeout(r,20));
        const work=[
          // 15 people post a new four-file post at the same time.
          ...people.slice(1,16).map((owner,i)=>timed(`post ${i}`,fourFilePost(owner))),
          // 8 friends report a four-file post.
          ...targets.map((post,i)=>timed(`report ${i}`,as(people[1+i],"insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'post',$3,'spam')",[people[1+i],people[0],post]))),
          // 8 people delete four of their own files at once (in a mixed order).
          ...spare.map(([owner,files],i)=>timed(`file delete ${i}`,as(owner,"delete from storage.objects where bucket_id='media' and name=any($1)",[files]))),
          // The daily cleanup runs too.
          timed('daily cleanup',asUser(db,null,tx=>tx.query('select count(*) from claim_media_cleanup(200)'),'service_role')),
        ];
        const results=[...await Promise.all(deletions),...await Promise.all(work)];
        const problems=results.filter(r=>r!=='ok');
        assert.deepEqual(problems,[],`round ${round}`);
        const evidence=(await db.query('select count(*)::int as n from private.report_media_evidence e join reports r on r.id=e.report_id where r.content_id=any($1)',[targets])).rows[0].n;
        assert.equal(evidence,32,`round ${round}: each report keeps its four files`);
        const left=(await db.query('select count(*)::int as n from messages where sender_id=any($1)',[[heavy,second]])).rows[0].n;
        assert.equal(left,0);rounds.push(results.length);
      }
      return {rounds};
    });
    // Entries this connection uses in PostgreSQL's shared lock table (tables, indexes and any advisory locks).
    const lockEntries=async client=>(await client.query('select count(*)::int as n from pg_locks where pid=pg_backend_pid()')).rows[0].n;
    if(includeFixes)await check('A keeper waits for a big delete of the same file, then sees the delete; a second delete of it does not wait',async()=>{
      const [owner]=await freshUsers('dbtwo_wait',1);
      const path=`${owner}/snaps/${crypto.randomUUID()}.jpg`;
      await as(owner,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
      // Two posts that use the same picture, deleted by two different changes at once.
      const shared=`${owner}/posts/${crypto.randomUUID()}.jpg`;
      await as(owner,"insert into storage.objects(bucket_id,name) values('media',$1)",[shared]);
      const posts=[];
      for(let i=0;i<2;i++)posts.push((await as(owner,'insert into posts(user_id,media_path) values($1,$2) returning id',[owner,shared])).rows[0].id);
      const other=await heavyAccount('dbtwo_hold',3000);
      const deleter=await pool.connect();await deleter.query('begin');
      await deleter.query('delete from auth.users where id=$1',[other]);
      await deleter.query("delete from storage.objects where bucket_id='media' and name=$1",[path]);
      await deleter.query('delete from posts where id=$1',[posts[0]]);
      const held=await lockEntries(deleter);
      const upload=as(owner,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]).then(()=>'saved',e=>e.message);
      const secondDelete=as(owner,'delete from posts where id=$1',[posts[1]]).then(()=>'deleted',e=>e.message);
      const early=await Promise.race([upload,new Promise(r=>setTimeout(()=>r('waiting'),300))]);
      const second=await Promise.race([secondDelete,new Promise(r=>setTimeout(()=>r('waiting'),300))]);
      await deleter.query('commit');deleter.release();
      const final=await upload;
      // The budget for one account deletion. PostgreSQL's shared lock table has room for max_locks_per_transaction (64)
      // × max_connections entries – 6,400 here, about 3,800 on Supabase's smallest computer – so ~400 for one deletion
      // is about a tenth of it. It was 400 until See who's online (29 Nov): its two tables (each with only its key) add
      // 4, which made it 403; Friends' birthdays (29 Nov) adds one more such table (2), which makes it 405. The rest is
      // room for one or two more features; past that, look at it again.
      assert.ok(held<=420,`held ${held} lock table entries`);assert.equal(early,'waiting');assert.match(final,/expired/);
      assert.equal(second,'deleted','two deletes of the same file must not wait for each other');
      return {held,early,final,second};
    });
    if(includeFixes)await check('An unrelated two-file post never deadlocks with a bulk delete',async()=>{
      // The old 1024-slot design: a bulk delete held slot H, then took every slot; a stranger's post
      // held a low slot L and waited for H (a different file in the same slot). Each waited for the other.
      const slotOf=async name=>(await db.query('select (hashtextextended($1,0) & 1023)::int as s',[name])).rows[0].s;
      const [x,y]=await freshUsers('dbtwo_dl',2);
      let high,hs;for(let i=0;!high;i++){const name=`${x}/posts/h${i}.jpg`;const s=await slotOf(name);if(s>=1000){high=name;hs=s;}}
      let low;for(let i=0;!low;i++){const name=`${y}/posts/l${i}.jpg`;if(await slotOf(name)<100)low=name;}
      let same;for(let i=0;!same;i++){const name=`${y}/posts/x${i}.jpg`;if(await slotOf(name)===hs)same=name;}
      const first=(await db.query('insert into posts(user_id,media_path) values($1,$2) returning id',[x,high])).rows[0].id;
      const more=(await db.query(`insert into posts(user_id,media_path) select $1::uuid,$1::text||'/posts/e'||g||'.jpg' from generate_series(1,40) g returning id`,[x])).rows.map(r=>r.id);
      const deleter=await pool.connect();await deleter.query('begin');
      await deleter.query('delete from posts where id=$1',[first]);
      const t0=Date.now();
      const keeper=asUser(db,y,tx=>tx.query('insert into posts(user_id,media_path,poster_path) values($1,$2,$3)',[y,low,same])).then(()=>'ok',e=>`error: ${e.message} after ${Date.now()-t0}ms`);
      const early=await Promise.race([keeper,new Promise(r=>setTimeout(()=>r('waiting'),300))]);
      const bulk=await deleter.query('delete from posts where id=any($1)',[more]).then(r=>r.rowCount,e=>`error: ${e.message}`);
      await deleter.query(typeof bulk==='number'?'commit':'rollback');deleter.release();
      const late=await keeper;
      assert.equal(bulk,40);assert.equal(late,'ok');assert.equal(early,'ok','a post with other file names must not wait for the delete');
      return {slot:hs,early,bulk,late};
    });
    if(includeFixes)await check('Thirty medium deletes held open at once fit in the lock table',async()=>{
      // Each person deletes 40 of their own posts in a change that stays open. The old slot design
      // used 1,024 entries per change and ran out of room ("out of shared memory") after a few.
      const people=await freshUsers('dbtwo_mid',30);
      for(const id of people)await db.query(`insert into posts(user_id,media_path) select $1::uuid,$1::text||'/posts/m'||g||'.jpg' from generate_series(1,40) g`,[id]);
      const open=[];let failure=null;let most=0;
      try {
        for(const [i,id] of people.entries()){
          const client=await pool.connect();open.push(client);
          try {
            await client.query('begin');await client.query('set local role authenticated');
            await client.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.role','authenticated',true)",[id]);
            const gone=(await client.query('delete from posts where user_id=$1',[id])).rowCount;
            if(gone!==40)throw new Error(`deleted ${gone}`);
            most=Math.max(most,await lockEntries(client));
          } catch(error){failure=`delete ${i+1}: ${error.message}`;break;}
        }
      } finally {for(const client of open){await client.query('rollback').catch(()=>{});client.release();}}
      assert.equal(failure,null);assert.ok(most<=400,`one delete used ${most} lock table entries`);
      return {open:people.length,mostEntries:most};
    });
    if(includeFixes)await check('An upload by someone else does not wait for a heavy account deletion',async()=>{
      const other=await heavyAccount('dbtwo_stall',3000);
      const [stranger]=await freshUsers('dbtwo_up',1);
      const deleter=await pool.connect();await deleter.query('begin');
      try {
        await deleter.query('delete from auth.users where id=$1',[other]);
        const t0=Date.now();
        const upload=as(stranger,"insert into storage.objects(bucket_id,name) values('media',$1)",[`${stranger}/posts/${crypto.randomUUID()}.jpg`]).then(()=>`saved after ${Date.now()-t0}ms`,e=>e.message);
        const early=await Promise.race([upload,new Promise(r=>setTimeout(()=>r('waiting'),500))]);
        await deleter.query('commit');
        const final=await upload;
        assert.match(early,/^saved/,'an unrelated upload must not wait for the deletion');
        return {early,final};
      } finally {await deleter.query('rollback').catch(()=>{});deleter.release();}
    });
    if(includeFixes)await check('The daily cleanup stays fast with 20,000 old peeks whose files are already gone',async()=>{
      // Final DB fix: the daily cleanup used to run its slow checks on every old peek, story and Guess Who
      // path ever made, even when the file was deleted long ago. Now only files that still exist are checked.
      const [sender,mate]=await freshUsers('dbfinal_clean',2);await friend(db,sender,mate);
      await db.query(`insert into messages(sender_id,recipient_id,kind,media_path,media_type)
        select $1::uuid,$2::uuid,'snap',$1::text||'/snaps/history-'||g||'.jpg','photo' from generate_series(1,20000) g`,[sender,mate]);
      const live=[];
      for(let n=0;n<3;n++){
        const path=`${sender}/snaps/live-${n}.jpg`;live.push(path);
        await as(sender,"insert into storage.objects(bucket_id,name) values('media',$1)",[path]);
        await as(sender,"insert into messages(sender_id,recipient_id,kind,media_path,media_type) values($1,$2,'snap',$3,'photo')",[sender,mate,path]);
      }
      await db.query("update messages set opened_at=now()-interval '8 days' where sender_id=$1",[sender]);
      // An old story kept for a report (never listed) and a file its owner deleted in the app (listed).
      const kept=`${sender}/stories/reported.jpg`;
      await as(sender,"insert into storage.objects(bucket_id,name) values('media',$1)",[kept]);
      const story=(await as(sender,'insert into stories(user_id,media_path) values($1,$2) returning id',[sender,kept])).rows[0].id;
      await as(mate,"insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,'story',$3,'spam')",[mate,sender,story]);
      await db.query("update stories set expires_at=now()-interval '9 days' where id=$1",[story]);
      const waiting=`${sender}/posts/waiting.jpg`;
      await as(sender,"insert into storage.objects(bucket_id,name) values('media',$1)",[waiting]);
      await as(sender,"delete from storage.objects where bucket_id='media' and name=$1",[waiting]);
      // Runs as the daily cleanup does (service role) and undoes any claims afterwards.
      const timed=async(sql,role='service_role')=>{
        const client=await pool.connect();
        try {
          await client.query('begin');await client.query('set local statement_timeout = 0');
          if(role)await client.query(`set local role ${role}`);
          const t0=Date.now();const rows=(await client.query(sql)).rows.map(r=>r.name);return {ms:Date.now()-t0,rows};
        } finally {await client.query('rollback');client.release();}
      };
      // First as a brand-new table without statistics (the worst case), then after "analyze"
      // (a live database keeps statistics up to date by itself).
      const fresh={listed:await timed('select name from media_cleanup_candidates(1000)'),claimed:await timed('select name from claim_media_cleanup(1000)')};
      await db.query('analyze');
      const listed=await timed('select name from media_cleanup_candidates(1000)');
      const claimed=await timed('select name from claim_media_cleanup(1000)');
      // The same list worked out the old way (20261213200000), for comparison.
      const old=await timed(`with dead as (
          select e.path from private.expired_media_paths() as e(path)
          union all select d.object_name from private.media_deferred_deletions d)
        select distinct d.path as name from dead d join storage.objects o on o.bucket_id='media' and o.name=d.path
        where d.path is not null and private.media_cleanup_eligible(d.path) order by d.path limit 1000`,null);
      assert.deepEqual(listed.rows,old.rows,'the list must be exactly the same as before');
      assert.deepEqual(fresh.listed.rows,listed.rows);
      assert.deepEqual(claimed.rows,listed.rows);assert.deepEqual(fresh.claimed.rows,listed.rows);
      for(const path of [...live,waiting])assert.ok(listed.rows.includes(path),path);
      assert.ok(!listed.rows.includes(kept),'a file kept for a report is never listed');
      assert.ok(!listed.rows.some(name=>name.includes('/snaps/history-')),'files that are already gone are never listed');
      assert.ok(fresh.listed.ms<4000&&fresh.claimed.ms<6000,`without statistics: listing ${fresh.listed.ms}ms, claiming ${fresh.claimed.ms}ms`);
      assert.ok(listed.ms<1000,`listing took ${listed.ms}ms`);assert.ok(claimed.ms<2000,`claiming took ${claimed.ms}ms`);
      return {oldPeeksWithoutFiles:20000,listed:listed.rows.length,noStats:{listMs:fresh.listed.ms,claimMs:fresh.claimed.ms},
        analyzed:{listMs:listed.ms,claimMs:claimed.ms,oldWayMs:old.ms}};
    });
    // Group dares (20261216000000_group_dare_votes.sql): ten people vote on one proof at the same time, change
    // their minds and take votes back, while someone who voted deletes their account. The totals on the proof
    // must always equal the votes table, and the doer gets one "cap" push and one "legit" push, no more.
    if(includeFixes)await check('Parallel group proof votes keep exact totals and send each push once',async()=>{
      const people=[];
      for(let i=0;i<12;i++)people.push((await db.query("insert into auth.users(id,email,raw_user_meta_data) values(gen_random_uuid(),$1,$2) returning id",[`votes${i}@example.invalid`,{username:`qa_votes_${i}`,display_name:`Votes ${i}`}])).rows[0].id);
      const as=(i,sql,params=[])=>asUser(db,people[i],tx=>tx.query(sql,params));
      for(let i=1;i<12;i++)await friend(db,people[0],people[i]);
      const grp=(await as(0,"select create_peek_group('QA vote race',$1::uuid[],current_date) as id",[people.slice(1)])).rows[0].id;
      const dare=(await as(0,"insert into group_messages(group_id,sender_id,kind,body) values($1,$2,'dare','Do ten jumps') returning id",[grp,people[0]])).rows[0].id;
      const proof=(await as(1,"insert into group_messages(group_id,sender_id,kind,dare_id,media_path,media_type) values($1,$2,'proof',$3,$4,'photo') returning id",[grp,people[1],dare,`${people[1]}/group/vote-race.jpg`])).rows[0].id;
      const token='ExponentPushToken[qa-native-votes]';
      await db.query("insert into push_tokens(token,user_id,platform) values($1,$2,'ios')",[token,people[1]]);
      const vote=(i,legit)=>as(i,'select vote_group_proof($1,$2,$3) as r',[proof,legit,people[i]]);
      await vote(11,false);
      const voters=[0,2,3,4,5,6,7,8,9,10];
      await pause('group_proof_votes',true);
      const runs=voters.map((who,n)=>(async()=>{for(const legit of [false,true,null,n<7]){await vote(who,legit);}})());
      // The person being deleted also votes at that moment: their vote waits for the deletion (or the other way
      // round), and is then refused or removed with the account. Neither may fail with a deadlock.
      const ownVote=vote(11,true).then(()=>'saved',e=>e.message);
      const deletion=db.query('delete from auth.users where id=$1',[people[11]]);
      const all=await Promise.allSettled([...runs,deletion]);
      await pause('group_proof_votes',false);
      const failures=all.filter(x=>x.status==='rejected').map(x=>x.reason.message);
      assert.deepEqual(failures,[]);
      const last=await ownVote;
      assert.ok(['saved','Please log in again','Only people in this group can vote'].includes(last),last);
      const row=(await db.query(`select g.proof_legit as legit,g.proof_cap as cap,
        (select count(*)::int from group_proof_votes v where v.proof_id=g.id and v.legit) as real_legit,
        (select count(*)::int from group_proof_votes v where v.proof_id=g.id and not v.legit) as real_cap
        from group_messages g where g.id=$1`,[proof])).rows[0];
      assert.equal(row.legit,row.real_legit);assert.equal(row.cap,row.real_cap);
      assert.deepEqual([row.legit,row.cap],[7,3]);
      const pushes=(await db.query("select body->0->>'title' as title from net.sent where body->0->>'to'=$1 and body->0->>'title' not like '👯 %' order by id",[token])).rows.map(r=>r.title);
      assert.deepEqual(pushes,['Someone called cap on your proof 🧢','The group says legit 🔥']);
      return {legit:row.legit,cap:row.cap,pushes:pushes.length,deletedVoter:last};
    });
    // A vote only counts while the voter is in the group. People leaving at the same moment as they (and others)
    // vote: whatever the order, no vote from someone who left stays, and the totals equal the votes table.
    if(includeFixes)await check('Members leaving while votes come in never leave a vote behind, and the totals stay exact',async()=>{
      const people=[];
      for(let i=0;i<12;i++)people.push((await db.query("insert into auth.users(id,email,raw_user_meta_data) values(gen_random_uuid(),$1,$2) returning id",[`leave${i}@example.invalid`,{username:`qa_leave_${i}`,display_name:`Leave ${i}`}])).rows[0].id);
      const as=(i,sql,params=[])=>asUser(db,people[i],tx=>tx.query(sql,params));
      for(let i=1;i<12;i++)await friend(db,people[0],people[i]);
      const grp=(await as(0,"select create_peek_group('QA leave race',$1::uuid[],current_date) as id",[people.slice(1)])).rows[0].id;
      const dare=(await as(0,"insert into group_messages(group_id,sender_id,kind,body) values($1,$2,'dare','Do ten jumps') returning id",[grp,people[0]])).rows[0].id;
      const proof=(await as(1,"insert into group_messages(group_id,sender_id,kind,dare_id,media_path,media_type) values($1,$2,'proof',$3,$4,'photo') returning id",[grp,people[1],dare,`${people[1]}/group/leave-race.jpg`])).rows[0].id;
      const vote=(i,legit)=>as(i,'select vote_group_proof($1,$2,$3) as r',[proof,legit,people[i]]);
      const leave=i=>as(i,'delete from peek_group_members where group_id=$1 and user_id=$2',[grp,people[i]]);
      // 2-5 stay; 6-11 vote while leaving (6-8 had already voted before).
      for(let i=6;i<9;i++)await vote(i,true);
      await pause('group_proof_votes',true);
      const refused=[];
      const runs=[
        ...[2,3,4,5].map((who,n)=>(async()=>{for(const legit of [true,false,n%2===0]){await vote(who,legit);}})()),
        ...[6,7,8,9,10,11].map(who=>Promise.all([vote(who,who%2===0).catch(e=>{refused.push(e.message);}),leave(who)])),
      ];
      const all=await Promise.allSettled(runs);
      await pause('group_proof_votes',false);
      const failures=all.filter(x=>x.status==='rejected').map(x=>x.reason.message);
      assert.deepEqual(failures,[]);
      assert.ok(refused.every(m=>m==='Only people in this group can vote'),JSON.stringify(refused));
      const stray=(await db.query('select count(*)::int as n from group_proof_votes v where v.proof_id=$1 and not exists (select 1 from peek_group_members m where m.group_id=$2 and m.user_id=v.user_id)',[proof,grp])).rows[0].n;
      assert.equal(stray,0);
      const row=(await db.query(`select g.proof_legit as legit,g.proof_cap as cap,
        (select count(*)::int from group_proof_votes v where v.proof_id=g.id and v.legit) as real_legit,
        (select count(*)::int from group_proof_votes v where v.proof_id=g.id and not v.legit) as real_cap
        from group_messages g where g.id=$1`,[proof])).rows[0];
      assert.equal(row.legit,row.real_legit);assert.equal(row.cap,row.real_cap);
      assert.deepEqual([row.legit,row.cap],[2,2]);
      return {legit:row.legit,cap:row.cap,refusedWhileLeaving:refused.length};
    });
    // Deleting an account at the same moment as something else removes the same proof. The deletion takes the
    // proofs first (in a fixed order), so the two take turns. A pause after each vote row is removed (before the
    // totals are counted again) widens the gap where they used to get stuck waiting for each other.
    if(includeFixes)await check('A voter deleting their account while the proof, its dare, its poster or the voter\'s place goes never deadlocks',async()=>{
      await db.exec(`create or replace function private.qa_pause_vote_delete() returns trigger language plpgsql as $$
        begin if current_setting('qa.pause',true)='on' then perform pg_sleep(1); end if; return null; end $$;
        create trigger a_qa_pause_votes after delete on public.group_proof_votes for each row execute function private.qa_pause_vote_delete();`);
      const results={};
      try {
        const scenarios=[
          ['the poster deletes the proof',({as,proof})=>as(1,'delete from group_messages where id=$1',[proof])],
          ['the dare sender deletes the dare',({as,dare})=>as(0,'delete from group_messages where id=$1',[dare])],
          ['the poster deletes their account',({people})=>db.query('delete from auth.users where id=$1',[people[1]])],
          ['another voter deletes their account',({people})=>db.query('delete from auth.users where id=$1',[people[3]])],
          ['the group maker removes the voter',({as,grp,people})=>as(0,'delete from peek_group_members where group_id=$1 and user_id=$2',[grp,people[2]])],
          ['the group maker deletes the group',({as,grp})=>as(0,'delete from peek_groups where id=$1',[grp])],
        ];
        for(const [n,[label,other]] of scenarios.entries()){
          const people=[];
          for(let i=0;i<5;i++)people.push((await db.query("insert into auth.users(id,email,raw_user_meta_data) values(gen_random_uuid(),$1,$2) returning id",[`gone${n}_${i}@example.invalid`,{username:`qa_gone_${n}_${i}`,display_name:`Gone ${i}`}])).rows[0].id);
          const as=(i,sql,params=[])=>asUser(db,people[i],tx=>tx.query(sql,params));
          for(let i=1;i<5;i++)await friend(db,people[0],people[i]);
          const grp=(await as(0,"select create_peek_group('QA gone',$1::uuid[],current_date) as id",[people.slice(1)])).rows[0].id;
          const dare=(await as(0,"insert into group_messages(group_id,sender_id,kind,body) values($1,$2,'dare','Jump') returning id",[grp,people[0]])).rows[0].id;
          const proof=(await as(1,"insert into group_messages(group_id,sender_id,kind,dare_id,media_path,media_type) values($1,$2,'proof',$3,$4,'photo') returning id",[grp,people[1],dare,`${people[1]}/group/gone-${n}.jpg`])).rows[0].id;
          for(const i of [2,3])await as(i,'select vote_group_proof($1,true,$2)',[proof,people[i]]);
          // The voter (people[2]) deletes their account, pausing after its vote row is removed.
          const voter=(async()=>{
            const client=await pool.connect();
            try {await client.query('begin');await client.query("select set_config('qa.pause','on',true)");await client.query('delete from auth.users where id=$1',[people[2]]);await client.query('commit');return 'ok';}
            catch(error){await client.query('rollback');return `ERR ${error.message}`;}finally{client.release();}
          })();
          await new Promise(r=>setTimeout(r,300));
          const second=await other({as,people,grp,dare,proof}).then(()=>'ok',e=>`ERR ${e.message}`);
          results[label]={voterDeletion:await voter,other:second};
          const left=(await db.query('select g.proof_legit,g.proof_cap,(select count(*)::int from group_proof_votes v where v.proof_id=g.id) as n from group_messages g where g.id=$1',[proof])).rows[0];
          if(left)assert.equal(left.proof_legit+left.proof_cap,left.n,label);
        }
      } finally {
        await db.exec('drop trigger if exists a_qa_pause_votes on public.group_proof_votes; drop function if exists private.qa_pause_vote_delete();');
      }
      for(const [label,r] of Object.entries(results))assert.deepEqual(r,{voterDeletion:'ok',other:'ok'},`${label}: ${JSON.stringify(r)}`);
      return results;
    });
    // Guess Who in a group chat (20261222000000_group_guess_who.sql): one person posts 6 group Guess Whos at
    // the same moment. Only 3 a day are allowed, so exactly 3 are saved. And a Guess Who posted while the group
    // is being deleted either goes with the group or is refused with "This group is gone" (never a database error).
    if(includeFixes)await check('Parallel group Guess Whos by one person stop at 3 a day, and a post racing the group\'s deletion fails cleanly',async()=>{
      const people=[];
      for(let i=0;i<4;i++)people.push((await db.query("insert into auth.users(id,email,raw_user_meta_data) values(gen_random_uuid(),$1,$2) returning id",[`guess${i}@example.invalid`,{username:`qa_guess_${i}`,display_name:`Guess ${i}`}])).rows[0].id);
      const as=(i,sql,params=[])=>asUser(db,people[i],tx=>tx.query(sql,params));
      for(let i=1;i<4;i++)await friend(db,people[0],people[i]);
      const grp=(await as(0,"select create_peek_group('QA guess race',$1::uuid[],current_date) as id",[people.slice(1)])).rows[0].id;
      const post=async(i,group,name)=>{
        await as(i,"insert into storage.objects(bucket_id,name) values('media',$1)",[name]);
        return as(i,'insert into mystery_posts(user_id,group_id,media_path) values($1,$2,$3)',[people[i],group,name]);
      };
      await pause('mystery_posts',true);
      const all=await Promise.allSettled(Array.from({length:6},(_,n)=>post(1,grp,`mystery/qa-guess-race-${n}.jpg`)));
      await pause('mystery_posts',false);
      const refused=all.filter(x=>x.status==='rejected').map(x=>x.reason.message);
      assert.deepEqual(refused,Array(3).fill('You can post 3 Guess Whos in this group a day'));
      const saved=(await db.query('select count(*)::int as n from mystery_posts where group_id=$1 and user_id=$2',[grp,people[1]])).rows[0].n;
      assert.equal(saved,3);
      await pause('mystery_posts',true);
      const racing=post(2,grp,'mystery/qa-guess-race-delete.jpg').then(()=>'saved',e=>e.message);
      await new Promise(r=>setTimeout(r,30));
      const deletion=await as(0,'delete from peek_groups where id=$1',[grp]).then(()=>'ok',e=>e.message);
      const posted=await racing;
      await pause('mystery_posts',false);
      assert.equal(deletion,'ok');
      assert.ok(['saved','This group is gone'].includes(posted),posted);
      const left=(await db.query('select count(*)::int as n from mystery_posts where group_id=$1',[grp])).rows[0].n;
      assert.equal(left,0);
      return {saved,refused:refused.length,racingPost:posted};
    });
    // Personal invite links (20261223000000_invite_links.sql). Everyone here is a new, invented person.
    const invitePeople=async(label,n,{adult=true}={})=>{
      const ids=[];
      for(let i=0;i<n;i++){
        const id=(await db.query("insert into auth.users(id,email,raw_user_meta_data) values(gen_random_uuid(),$1,$2) returning id",[`${label}${i}@example.invalid`,{username:`qa_${label}_${i}`,display_name:`${label} ${i}`}])).rows[0].id;
        if(adult)await asUser(db,id,tx=>tx.query("select set_birthday((current_date-interval '25 years')::date)"));
        ids.push(id);
      }
      return ids;
    };
    const inviteCode=async id=>(await asUser(db,id,tx=>tx.query('select my_invite_code() as c'))).rows[0].c;
    const acceptInvite=(id,code)=>asUser(db,id,tx=>tx.query('select accept_invite($1,$2) as r',[code,id])).then(r=>r.rows[0].r,e=>e.message);
    const tally=list=>list.reduce((all,x)=>({...all,[x]:(all[x]??0)+1}),{});
    // One person uses 25 different links at the same moment: only 20 a day are allowed.
    if(includeFixes)await check('25 invite links used at once by one person stop at exactly 20 a day',async()=>{
      const [me,...owners]=await invitePeople('invme',26);
      const codes=[];for(const id of owners)codes.push(await inviteCode(id));
      await pause('friendships',true);
      const results=await Promise.all(codes.map(code=>acceptInvite(me,code)));
      await pause('friendships',false);
      const made=(await db.query('select count(*)::int as n from friendships where requester_id=$1',[me])).rows[0].n;
      const logged=(await db.query('select count(*)::int as n from private.invite_accepts where accepter=$1',[me])).rows[0].n;
      assert.deepEqual(tally(results),{friends:20,"You've used a lot of invites today – try again tomorrow":5});
      assert.equal(made,20);assert.equal(logged,20);
      return {friendships:made,results:tally(results)};
    });
    // 25 people use one link at the same moment: 20 a day, and its owner is told exactly once.
    if(includeFixes)await check('25 people using one invite link at once stop at exactly 20, and its owner gets one "busy" notification',async()=>{
      const [owner]=await invitePeople('invowner',1);
      await db.query("insert into push_tokens(token,user_id,platform) values('ExponentPushToken[qa-invite-owner]',$1,'ios')",[owner]);
      const guests=await invitePeople('invguest',25);
      const code=await inviteCode(owner);
      await pause('friendships',true);
      const results=await Promise.all(guests.map(id=>acceptInvite(id,code)));
      await pause('friendships',false);
      const made=(await db.query("select count(*)::int as n from friendships where addressee_id=$1 and status='accepted'",[owner])).rows[0].n;
      const busy=(await db.query("select count(*)::int as n from net.sent where body->0->>'to'='ExponentPushToken[qa-invite-owner]' and body->0->>'body' like 'Lots of people used your invite link today%'")).rows[0].n;
      assert.deepEqual(tally(results),{friends:20,'This invite link is busy – try again tomorrow':5});
      assert.equal(made,20);assert.equal(busy,1);
      return {friendships:made,busyNotifications:busy};
    });
    // Two people use each other's links at the same moment: one friendship, never two rows or an error.
    if(includeFixes)await check("Two people using each other's invite links at once make exactly one friendship",async()=>{
      const [a,b]=await invitePeople('invpair',2);
      const [codeA,codeB]=[await inviteCode(a),await inviteCode(b)];
      await pause('friendships',true);
      const results=await Promise.all([acceptInvite(a,codeB),acceptInvite(b,codeA)]);
      await pause('friendships',false);
      const rows=(await db.query("select status from friendships where least(requester_id,addressee_id)=least($1::uuid,$2::uuid) and greatest(requester_id,addressee_id)=greatest($1::uuid,$2::uuid)",[a,b])).rows;
      assert.deepEqual(rows,[{status:'accepted'}]);assert.deepEqual([...results].sort(),['already','friends']);
      return {results};
    });
    // "Get a new link" while people are using the old one: whatever finished first is removed again,
    // and nobody gets in afterwards with the old link.
    if(includeFixes)await check('Getting a new invite link while 10 people use the old one leaves no request from the old link',async()=>{
      const [teen]=await invitePeople('invteen',1,{adult:false});
      await asUser(db,teen,tx=>tx.query("select set_birthday((current_date-interval '15 years')::date)"));
      const guests=await invitePeople('invrace',10);
      const old=await inviteCode(teen);
      await pause('friendships',true);
      // Five start first; the new link is asked for while they are still saving; five more start just after.
      const accepts=guests.slice(0,5).map(id=>acceptInvite(id,old));
      await new Promise(r=>setTimeout(r,250));
      const reset=asUser(db,teen,tx=>tx.query('select reset_invite_code() as c')).then(r=>r.rows[0].c,e=>`error: ${e.message}`);
      await new Promise(r=>setTimeout(r,50));
      accepts.push(...guests.slice(5).map(id=>acceptInvite(id,old)));
      const results=await Promise.all(accepts);const fresh=await reset;
      await pause('friendships',false);
      const left=(await db.query('select count(*)::int as n from friendships where addressee_id=$1',[teen])).rows[0].n;
      assert.match(fresh,/^[23456789BCDFGHJKLMNPQRSTVWXZ]{10}$/);assert.notEqual(fresh,old);
      for(const r of results)assert.ok(['requested',"This invite link doesn't work any more"].includes(r),r);
      assert.ok(results.includes('requested'),'some used the old link before the reset');
      assert.ok(results.slice(5).every(r=>r==="This invite link doesn't work any more"),`after the reset the old link must not work: ${results.slice(5)}`);
      assert.equal(left,0);
      assert.equal(await acceptInvite(guests[0],old),"This invite link doesn't work any more");
      return {results:tally(results),requestsLeft:left};
    });
    // Account deletions racing invites and unfriends. A pause (only while qa.pause is on, in that one
    // transaction) widens the gaps where they used to get stuck waiting for each other ("deadlock detected"):
    // * "A_qa_pause_profile" runs right after the leaving person's profile row is removed and before
    //   everything that goes with it (triggers run in name order, and "A" comes before the others);
    // * "A_qa_pause_friendship" runs while an invite is saving its friendship.
    const withAccountPauses=async fn=>{
      await db.exec(`create or replace function private.qa_pause_when_asked() returns trigger language plpgsql as $$
          begin if current_setting('qa.pause',true)='on' then perform pg_sleep(tg_argv[0]::float8); end if;
          if tg_op='INSERT' then return new; end if; return old; end $$;
        create trigger "A_qa_pause_profile" after delete on public.profiles for each row execute function private.qa_pause_when_asked('1.5');
        create trigger "A_qa_pause_friendship" before insert on public.friendships for each row execute function private.qa_pause_when_asked('0.5');`);
      try {return await fn();}
      finally {await db.exec('drop trigger if exists "A_qa_pause_profile" on public.profiles; drop trigger if exists "A_qa_pause_friendship" on public.friendships; drop function if exists private.qa_pause_when_asked();');}
    };
    const deleteAccount=async(id,{paused=false}={})=>{
      const client=await pool.connect();
      try {await client.query('begin');if(paused)await client.query("select set_config('qa.pause','on',true)");await client.query('delete from auth.users where id=$1',[id]);await client.query('commit');return 'ok';}
      catch(error){await client.query('rollback');return `ERR ${error.message}`;}finally{client.release();}
    };
    const leftOf=async id=>(await db.query(`select (select count(*)::int from auth.users where id=$1) as account,
        (select count(*)::int from public.friendships where $1 in (requester_id,addressee_id)) as friendships,
        (select count(*)::int from public.invite_codes where user_id=$1) as codes,
        (select count(*)::int from private.past_links where $1 in (person_a,person_b)) as "pastLinks"`,[id])).rows[0];
    const nothingLeft={account:0,friendships:0,codes:0,pastLinks:0};
    // Someone uses a link while its owner deletes their account. The invite takes the owner's profile before
    // the code, like the deletion does, so the two take turns: the deletion always goes through, and the invite
    // either finished first (and is removed with the account) or says the link doesn't work any more.
    if(includeFixes)await check("An invite link used while its owner deletes their account never deadlocks: the deletion goes through, the invite finishes first or \"doesn't work any more\"",async()=>{
      const NOT_WORKING="This invite link doesn't work any more";
      return withAccountPauses(async()=>{
        // 1. The owner is already deleting their account when Add is tapped (the deletion pauses for 1.5 s).
        const [owner1,guest1]=await invitePeople('invgone',2);
        const code1=await inviteCode(owner1);
        const deletion1=deleteAccount(owner1,{paused:true});
        await new Promise(r=>setTimeout(r,300));
        const accept1=await acceptInvite(guest1,code1);
        const first={deletion:await deletion1,accept:accept1,left:await leftOf(owner1)};
        assert.deepEqual(first,{deletion:'ok',accept:NOT_WORKING,left:nothingLeft},`deletion first: ${JSON.stringify(first)}`);
        // 2. Add is tapped just before the owner deletes their account (the invite pauses 0.5 s while saving).
        const [owner2,guest2]=await invitePeople('invgone2',2);
        const code2=await inviteCode(owner2);
        const accepting=asUser(db,guest2,async tx=>{
          await tx.query("select set_config('qa.pause','on',true)");
          return (await tx.query('select accept_invite($1,$2) as r',[code2,guest2])).rows[0].r;
        }).catch(e=>e.message);
        await new Promise(r=>setTimeout(r,150));
        const deletion2=await deleteAccount(owner2);
        const second={deletion:deletion2,accept:await accepting,left:await leftOf(owner2)};
        assert.equal(second.deletion,'ok',`invite first: ${JSON.stringify(second)}`);
        assert.ok(['friends',NOT_WORKING].includes(second.accept),`invite first: ${JSON.stringify(second)}`);
        assert.deepEqual(second.left,nothingLeft,`invite first: ${JSON.stringify(second)}`);
        assert.equal((await db.query('select count(*)::int as n from public.friendships where $1 in (requester_id,addressee_id)',[guest2])).rows[0].n,0);
        return {deletionFirst:first.accept,inviteFirst:second.accept};
      });
    });
    // Someone unfriends (or says no to) a person who is deleting their account at that moment. Remembering the
    // removed pair (private.past_links) doesn't wait for the leaving person's profile, so the two never get
    // stuck, and the deletion still removes that line afterwards.
    if(includeFixes)await check('Unfriending or saying no while the other person deletes their account never deadlocks, and no past_links line is left for the deleted account',async()=>{
      return withAccountPauses(async()=>{
        const results={};
        const scenarios=[
          ['unfriend',async(leaver,other)=>{await friend(db,leaver,other);return ()=>asUser(db,other,tx=>tx.query('delete from friendships where requester_id=$1 or addressee_id=$1',[other]));}],
          ['say no to a friend request',async(leaver,other)=>{
            const id=(await db.query("insert into friendships(requester_id,addressee_id,status) values($1,$2,'pending') returning id",[leaver,other])).rows[0].id;
            return ()=>asUser(db,other,tx=>tx.query('select respond_to_friend_request($1,false)',[id]));
          }],
        ];
        for(const [n,[label,setup]] of scenarios.entries()){
          const [leaver,other]=await invitePeople(`pastgone${n}`,2);
          const removal=await setup(leaver,other);
          const deletion=deleteAccount(leaver,{paused:true});
          await new Promise(r=>setTimeout(r,300));
          const removed=await removal().then(()=>'ok',e=>`ERR ${e.message}`);
          results[label]={deletion:await deletion,removal:removed,left:await leftOf(leaver)};
        }
        for(const [label,r] of Object.entries(results))assert.deepEqual(r,{deletion:'ok',removal:'ok',left:nothingLeft},`${label}: ${JSON.stringify(r)}`);
        // Without a deletion, unfriending still remembers the pair.
        const [a,b]=await invitePeople('pastkept',2);
        await friend(db,a,b);
        await asUser(db,a,tx=>tx.query('delete from friendships where requester_id=$1 or addressee_id=$1',[a]));
        assert.equal((await leftOf(a)).pastLinks,1);
        return results;
      });
    });
    // Lives 🔴 (20261226000000_livestreams.sql). The "busy" limits (lives at the same time) hold even when
    // several people press Go live at the same moment; a pass is never given to someone whose removal is
    // being saved at that very moment; a removal and the once-a-minute audit never wait on each other.
    if(includeFixes){
      const liveHosts=async(label,n)=>{
        const ids=await invitePeople(label,n);
        const fan=(await invitePeople(`${label}fan`,1))[0];
        for(const id of ids){
          await friend(db,id,fan);
          await db.query("insert into legal_acceptances(user_id,document,version) values($1,'live_rules','2026-11-20') on conflict do nothing",[id]);
        }
        return {ids,fan};
      };
      await db.query("update private.live_settings set who_can_go_live='everyone'");
      await check('Lives: people pressing Go live at the same moment can\'t pass the lives-at-once limit',async()=>{
        await db.query('update lives set ended_at=now() where ended_at is null');
        await db.query('update private.live_settings set max_live_now=2');
        const {ids}=await liveHosts('liverace',5);
        await asUser(db,ids[0],tx=>tx.query('select start_live($1)',[ids[0]]));
        await pause('lives',true);
        const all=await Promise.allSettled(ids.slice(1).map(id=>asUser(db,id,tx=>tx.query('select start_live($1)',[id]))));
        await pause('lives',false);
        const open=(await db.query('select count(*)::int as n from lives where ended_at is null')).rows[0].n;
        const refused=all.filter(x=>x.status==='rejected').map(x=>x.reason.hint);
        await db.query('update lives set ended_at=now() where ended_at is null');
        await db.query('update private.live_settings set max_live_now=4');
        assert.equal(open,2,`lives at once: ${open}`);
        assert.deepEqual(refused,['live_busy','live_busy','live_busy']);
        return {open,refused:refused.length};
      });
      await check('Lives: a pass asked for while the host\'s "Remove" is being saved waits for it and is refused',async()=>{
        const {ids:[host],fan}=await liveHosts('liveremove',1);
        const live=(await asUser(db,host,tx=>tx.query('select start_live($1) as id',[host]))).rows[0].id;
        await asUser(db,host,tx=>tx.query('select live_on_air($1)',[live]));
        const first=(await asUser(db,null,tx=>tx.query('select live_join($1,$2) as r',[fan,live]),'service_role')).rows[0].r;
        assert.equal(first.ok,true);
        // The host's Remove, not saved yet.
        const client=await pool.connect();
        let joining;
        try {
          await client.query('begin');
          await client.query("set local role authenticated");
          await client.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.role','authenticated',true)",[host]);
          await client.query('select remove_live_viewer($1,$2)',[live,fan]);
          joining=asUser(db,null,tx=>tx.query('select live_join($1,$2) as r',[fan,live]),'service_role').then(r=>r.rows[0].r,e=>`ERR ${e.message}`);
          await new Promise(r=>setTimeout(r,300));
          await client.query('commit');
        } catch(error){await client.query('rollback');throw error;} finally{client.release();}
        const second=await joining;
        await db.query('update lives set ended_at=now() where id=$1',[live]);
        assert.deepEqual(second,{ok:false,reason:'removed'});
        return second;
      });
      await check('Lives: the host removing someone and the minute audit at the same time never deadlock',async()=>{
        const {ids:[host]}=await liveHosts('liveaudit',1);
        const fans=await invitePeople('liveauditfan',12);
        for(const fan of fans)await friend(db,host,fan);
        const live=(await asUser(db,host,tx=>tx.query('select start_live($1) as id',[host]))).rows[0].id;
        await asUser(db,host,tx=>tx.query('select live_on_air($1)',[live]));
        for(const fan of fans)await asUser(db,null,tx=>tx.query('select live_join($1,$2)',[fan,live]),'service_role');
        const room=`live_${live}`;
        const errors=[];
        for(const fan of fans){
          const all=await Promise.allSettled([
            asUser(db,null,tx=>tx.query('select live_audit($1,$2,$3)',[room,[host,...fans],[]]),'service_role'),
            asUser(db,host,tx=>tx.query('select remove_live_viewer($1,$2)',[live,fan])),
            asUser(db,null,tx=>tx.query('select live_audit($1,$2,$3)',[room,[...fans].reverse(),[]]),'service_role'),
          ]);
          for(const x of all)if(x.status==='rejected')errors.push(x.reason.message);
        }
        await db.query('update lives set ended_at=now() where id=$1',[live]);
        assert.deepEqual(errors,[]);
        return {rounds:fans.length};
      });
    }
    // Pull up 📍 (20270105000000_pull_up.sql). Answers at the same moment keep the totals exact and the sender hears
    // once; one person's parallel sends stop at 10 a day; answers racing an unfriend, a block, an account deletion
    // and the sender calling it off never wait for each other forever.
    if(includeFixes){
      const pullUpPeople=async(label,n)=>{
        const [sender,...guests]=await invitePeople(label,n+1);
        for(const g of guests)await friend(db,sender,g);
        return {sender,guests};
      };
      const sendPullUp=(sender,guests,id=crypto.randomUUID())=>asUser(db,sender,tx=>tx.query("select send_pull_up($1,$2::uuid[],'Movie night','My place',null,$3) as n",[id,guests,sender])).then(r=>({id,n:r.rows[0].n}));
      const answerPullUp=(g,id,coming)=>asUser(db,g,tx=>tx.query('select answer_pull_up($1,$2,$3) as a',[id,coming,g])).then(r=>r.rows[0].a,e=>`ERR ${e.message}`);
      await check('Pull up: 12 friends answering at the same moment keep the totals exact, and the sender hears once',async()=>{
        const {sender,guests}=await pullUpPeople('pullans',12);
        const token=`ExponentPushToken[qa-pull-up-${sender}]`;
        await db.query("insert into push_tokens(token,user_id,platform) values($1,$2,'ios')",[token,sender]);
        const {id}=await sendPullUp(sender,guests);
        const first=await Promise.all(guests.map((g,k)=>answerPullUp(g,id,k%3!==0)));
        const second=await Promise.all(guests.map((g,k)=>answerPullUp(g,id,k%2===0)));
        assert.deepEqual([...first,...second].filter(a=>a.startsWith('ERR')),[]);
        const r=(await db.query(`select p.invited_count,p.going_count,p.cant_count,
          (select count(*) filter (where i.answer='going')::int from pull_up_invitees i where i.pull_up_id=p.id) as going,
          (select count(*) filter (where i.answer='cant')::int from pull_up_invitees i where i.pull_up_id=p.id) as cant
          from pull_ups p where p.id=$1`,[id])).rows[0];
        assert.deepEqual([r.invited_count,r.going_count,r.cant_count],[12,r.going,r.cant]);
        assert.equal(r.going,6);
        const heard=(await db.query("select count(*)::int as n from net.sent where body->0->>'to'=$1",[token])).rows[0].n;
        assert.equal(heard,1);
        return {going:r.going,cant:r.cant,pushes:heard};
      });
      await check('Pull up: one person\'s parallel sends stop at exactly 10 a day',async()=>{
        const {sender,guests}=await pullUpPeople('pullsend',1);
        const all=await Promise.allSettled(Array.from({length:15},()=>sendPullUp(sender,guests)));
        const sent=all.filter(x=>x.status==='fulfilled').length;
        const refused=all.filter(x=>x.status==='rejected').map(x=>x.reason.message);
        assert.equal(sent,10);
        assert.ok(refused.every(m=>m==='You\'ve sent a lot of pull ups today – try again tomorrow.'),refused.join(' | '));
        assert.equal((await db.query('select count(*)::int as n from pull_ups where sender_id=$1',[sender])).rows[0].n,10);
        assert.equal((await db.query('select count(*)::int as n from private.pull_up_send_log where user_id=$1',[sender])).rows[0].n,10);
        return {sent,refused:refused.length};
      });
      // Blocking someone at the very moment their account is deleted is refused by the blocks table's own link to
      // the account (that's older than Pull up and fine): the block has nothing left to block.
      const raceOk=new Set(['ERR This pull up has ended or was called off.','ERR insert or update on table "blocks" violates foreign key constraint "blocks_blocked_id_fkey"']);
      await check('Pull up: answers racing unfriends, blocks, account deletions, call-offs and the tidy-up never deadlock',async()=>{
        const errors=[];
        const rounds=12;
        for(let round=0;round<rounds;round++){
          const {sender,guests}=await pullUpPeople(`pullrace${round}`,8);
          // A second pull up, from guest 0 to the sender and guest 1, so the locks cross between two pull ups.
          await friend(db,guests[0],guests[1]);
          const {id}=await sendPullUp(sender,guests);
          const {id:other}=await sendPullUp(guests[0],[sender,guests[1]]);
          const done=p=>p.then(()=>'ok',e=>`ERR ${e.message}`);
          const kind=round%4;
          const jobs=[
            ...guests.slice(0,4).map((g,k)=>answerPullUp(g,id,k%2===0)),
            answerPullUp(sender,other,true),answerPullUp(guests[1],other,true),
            done(asUser(db,guests[4],tx=>tx.query('delete from friendships where $1 in (requester_id,addressee_id)',[sender]))),
            done(asUser(db,guests[5],tx=>tx.query('select block_user($1,$2)',[sender,guests[5]]))),
            done(db.query('delete from auth.users where id=$1',[guests[6]])),
            answerPullUp(guests[7],id,false),
          ];
          // At the same moment: the sender calls it off; or deletes their account (while answering the other one);
          // or guest 0 deletes theirs while calling off their own; or the tidy-up runs while two guests unfriend.
          if(kind===0)jobs.push(done(asUser(db,sender,tx=>tx.query('select cancel_pull_up($1,$2)',[id,sender]))));
          if(kind===1)jobs.push(done(db.query('delete from auth.users where id=$1',[sender])));
          if(kind===2)jobs.push(done(db.query('delete from auth.users where id=$1',[guests[0]])),done(asUser(db,guests[0],tx=>tx.query('select cancel_pull_up($1,$2)',[other,guests[0]]))));
          if(kind===3)jobs.push(done(db.query('select private.pull_up_tidy()')),done(asUser(db,guests[1],tx=>tx.query('delete from friendships where $1 in (requester_id,addressee_id)',[guests[0]]))));
          for(const r of await Promise.all(jobs))if(r.startsWith('ERR')&&!raceOk.has(r))errors.push(`round ${round}: ${r}`);
          for(const p of [id,other]){
            const left=(await db.query(`select p.invited_count,p.going_count,p.cant_count,
              (select count(*)::int from pull_up_invitees i where i.pull_up_id=p.id) as invited,
              (select count(*) filter (where i.answer='going')::int from pull_up_invitees i where i.pull_up_id=p.id) as going,
              (select count(*) filter (where i.answer='cant')::int from pull_up_invitees i where i.pull_up_id=p.id) as cant
              from pull_ups p where p.id=$1`,[p])).rows[0];
            if(left)assert.deepEqual([left.invited_count,left.going_count,left.cant_count],[left.invited,left.going,left.cant],`round ${round}`);
            if(p===id&&kind<2)assert.equal(left,undefined,`round ${round}: called off or deleted`);
            // The unfriended, blocked and deleted guests are taken off (in kind 2 guest 0's deleted account too).
            if(p===id&&kind>=2)assert.equal(left.invited,kind===2?4:5,`round ${round}`);
          }
        }
        assert.deepEqual(errors,[]);
        return {rounds};
      });
      // A send and an unfriend or block at the very same moment, in both orders, held open on purpose so the other one
      // really runs in the middle (like "I'm in" on Plans below). send_pull_up holds the friendships first, so the
      // unfriend waits for the send and then takes the friend off it, or the send waits for the unfriend and leaves
      // that friend out. Afterwards nobody is invited by someone who isn't their friend, and the total matches.
      await check('Pull up: a send and an unfriend or block at the same moment never leave an invite between non-friends',async()=>{
        const open=async(user)=>{
          const c=await pool.connect();
          await c.query('begin');await c.query('set local role authenticated');
          await c.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[user]);
          return c;
        };
        const settled=(p)=>Promise.race([p.then(()=>'done',()=>'done'),new Promise(r=>setTimeout(()=>r('waiting'),400))]);
        const results=[];
        for(const [order,how] of [['send first','unfriend'],['send first','block'],['unfriend first','unfriend'],['unfriend first','block']]){
          const {sender,guests:[g,stays]}=await pullUpPeople(`pullcut-${order.split(' ')[0]}-${how}`,2);
          const id=crypto.randomUUID();
          const cut=()=>how==='block'
            ?asUser(db,g,tx=>tx.query('select block_user($1,$2)',[sender,g]))
            :asUser(db,g,tx=>tx.query('delete from friendships where $1 in (requester_id,addressee_id)',[sender]));
          let outcome;
          if(order==='send first'){
            const c=await open(sender);
            let other=null;
            try{
              await c.query("select send_pull_up($1,$2::uuid[],'Movie night','My place',null,$3)",[id,[g,stays],sender]);
              other=cut();
              // The unfriend waits for the send to be saved…
              assert.equal(await settled(other),'waiting',`${order}/${how}: the unfriend waits`);
              await c.query('commit');
              await other;
            }finally{
              // Never hand a connection back still in this transaction (as an app user), even when a check failed.
              await c.query('rollback').catch(()=>{});c.release();
              await other?.catch(()=>{});
            }
            outcome='sent, then taken off';
          }else{
            const c=await open(g);
            let send=Promise.resolve();
            try{
              if(how==='block')await c.query('select block_user($1,$2)',[sender,g]);
              else await c.query('delete from friendships where $1 in (requester_id,addressee_id)',[sender]);
              send=asUser(db,sender,tx=>tx.query("select send_pull_up($1,$2::uuid[],'Movie night','My place',null,$3) as n",[id,[g,stays],sender]))
                .then(r=>`sent to ${r.rows[0].n}`,e=>`ERR ${e.message}`);
              // … or the send waits for the unfriend, and then leaves that friend out.
              assert.equal(await settled(send),'waiting',`${order}/${how}: the send waits`);
              await c.query('commit');
              outcome=await send;
            }finally{
              await c.query('rollback').catch(()=>{});c.release();
              await send;
            }
            assert.equal(outcome,'sent to 1',`${order}/${how}`);
          }
          const r=(await db.query(`select p.invited_count,(select count(*)::int from pull_up_invitees i where i.pull_up_id=p.id) as invited,
            (select array_agg(i.user_id::text) from pull_up_invitees i where i.pull_up_id=p.id) as who from pull_ups p where p.id=$1`,[id])).rows[0];
          assert.deepEqual([r.invited_count,r.invited,r.who],[1,1,[stays]],`${order}/${how}: only the friend who stayed is invited`);
          results.push(`${order}/${how}: ${outcome}`);
        }
        return results;
      });
      // Reporting the same pull up twice at the same moment (two phones, or a retry while the first is still on the
      // server) saves it once, so the owner gets one "🚩 New report".
      await check('Pull up: two reports of the same pull up at the same moment save it once',async()=>{
        const {sender,guests:[g]}=await pullUpPeople('pullreport',1);
        const {id}=await sendPullUp(sender,[g]);
        await pause('reports',true);
        let all;
        try{
          all=await Promise.allSettled(Array.from({length:4},()=>asUser(db,g,tx=>tx.query("select report_pull_up($1,'spam',$2)",[id,g]))));
        }finally{await pause('reports',false);}
        assert.deepEqual(all.filter(x=>x.status==='rejected').map(x=>x.reason.message),[]);
        const saved=(await db.query("select count(*)::int as n from reports where reporter_id=$1 and details like 'Pull up %'",[g])).rows[0].n;
        assert.equal(saved,1);
        return {saved};
      });
    }
    // Plans board 📋 (20270106000000_plans.sql). "I'm in" at the same moment keeps the count exact and the poster hears
    // once; one person's parallel posts stop at 3 up at once; joins racing an unfriend, a block, a delete, account
    // deletions (also a join from the account being deleted, with Pull up rows there too) and the tidy-up never wait
    // for each other forever.
    if(includeFixes){
      const planPeople=async(label,n)=>{
        const [poster,...guests]=await invitePeople(label,n+1);
        for(const g of guests)await friend(db,poster,g);
        return {poster,guests};
      };
      const postPlan=(poster,id=crypto.randomUUID())=>asUser(db,poster,tx=>tx.query("select post_plan($1,'Gym at 6',null,$2) as e",[id,poster])).then(()=>id);
      const joinPlan=(g,id,joining)=>asUser(db,g,tx=>tx.query('select join_plan($1,$2,$3) as j',[id,joining,g])).then(r=>String(r.rows[0].j),e=>`ERR ${e.message}`);
      const planCount=async(id)=>(await db.query(`select p.joined_count,(select count(*)::int from plan_joins j where j.plan_id=p.id) as joins
        from plans p where p.id=$1`,[id])).rows[0];
      await check('Plans: 12 friends tapping "I\'m in" at the same moment keep the count exact, and the poster hears once',async()=>{
        const {poster,guests}=await planPeople('planjoin',12);
        const token=`ExponentPushToken[qa-plan-${poster}]`;
        await db.query("insert into push_tokens(token,user_id,platform) values($1,$2,'ios')",[token,poster]);
        const id=await postPlan(poster);
        const first=await Promise.all(guests.map(g=>joinPlan(g,id,true)));
        const second=await Promise.all(guests.map((g,k)=>joinPlan(g,id,k%2===0)));
        assert.deepEqual([...first,...second].filter(a=>a.startsWith('ERR')),[]);
        const r=await planCount(id);
        assert.deepEqual([r.joined_count,r.joins],[6,6]);
        const heard=(await db.query("select count(*)::int as n from net.sent where body->0->>'to'=$1",[token])).rows[0].n;
        assert.equal(heard,1);
        return {joined:r.joins,pushes:heard};
      });
      await check('Plans: one person\'s parallel posts stop at exactly 3 up at once',async()=>{
        const {poster}=await planPeople('planpost',1);
        const all=await Promise.allSettled(Array.from({length:12},()=>postPlan(poster)));
        const posted=all.filter(x=>x.status==='fulfilled').length;
        const refused=all.filter(x=>x.status==='rejected').map(x=>x.reason.message);
        assert.equal(posted,3);
        assert.ok(refused.every(m=>m==='You have 3 plans up already – delete one first.'),refused.join(' | '));
        assert.equal((await db.query('select count(*)::int as n from plans where user_id=$1',[poster])).rows[0].n,3);
        assert.equal((await db.query('select count(*)::int as n from private.plan_post_log where user_id=$1',[poster])).rows[0].n,3);
        return {posted,refused:refused.length};
      });
      // "I'm in" and an unfriend or block at the very same moment, in both orders, held open on purpose so the other
      // one really runs in the middle. Afterwards there is never an "I'm in" between two people who aren't friends.
      await check('Plans: "I\'m in" and an unfriend or block at the same moment never leave an "I\'m in" between non-friends',async()=>{
        const open=async(user)=>{
          const c=await pool.connect();
          await c.query('begin');await c.query('set local role authenticated');
          await c.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[user]);
          return c;
        };
        const settled=(p)=>Promise.race([p.then(()=>'done',()=>'done'),new Promise(r=>setTimeout(()=>r('waiting'),400))]);
        const results=[];
        for(const [order,how] of [['join first','unfriend'],['join first','block'],['unfriend first','unfriend'],['unfriend first','block']]){
          const {poster,guests:[g]}=await planPeople(`planrace-${order.split(' ')[0]}-${how}`,1);
          const id=await postPlan(poster);
          const cut=()=>how==='block'
            ?asUser(db,poster,tx=>tx.query('select block_user($1,$2)',[g,poster]))
            :asUser(db,g,tx=>tx.query('delete from friendships where $1 in (requester_id,addressee_id)',[poster]));
          let outcome;
          if(order==='join first'){
            const c=await open(g);
            let other=null;
            try{
              await c.query('select join_plan($1,true,$2)',[id,g]);
              other=cut();
              // The unfriend waits for the "I'm in" to be saved…
              assert.equal(await settled(other),'waiting',`${order}/${how}: the unfriend waits`);
              await c.query('commit');
              await other;
            }finally{
              // Never hand a connection back still in this transaction (as an app user), even when a check failed.
              await c.query('rollback').catch(()=>{});c.release();
              await other?.catch(()=>{});
            }
            outcome='joined, then taken off';
          }else{
            const c=await pool.connect();
            let tap=Promise.resolve();
            try{
              await c.query('begin');
              if(how==='block'){
                await c.query('set local role authenticated');
                await c.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",[poster]);
                await c.query('select block_user($1,$2)',[g,poster]);
              }else{
                await c.query('delete from friendships where $1 in (requester_id,addressee_id) and $2 in (requester_id,addressee_id)',[poster,g]);
              }
              tap=joinPlan(g,id,true);
              // … or the "I'm in" waits for the unfriend, and then finds they're not friends any more.
              assert.equal(await settled(tap),'waiting',`${order}/${how}: the "I'm in" waits`);
              await c.query('commit');
              outcome=await tap;
            }finally{
              await c.query('rollback').catch(()=>{});c.release();
              await tap;
            }
            assert.equal(outcome,'ERR This plan is over or was deleted.',`${order}/${how}`);
          }
          const r=await planCount(id);
          assert.deepEqual([r.joined_count,r.joins],[0,0],`${order}/${how}: nobody is in`);
          results.push(`${order}/${how}: ${outcome}`);
        }
        return results;
      });
      // Joining at the very moment your own account is deleted: either it goes first, or it finds the account gone.
      const planRaceOk=new Set(['ERR This plan is over or was deleted.','ERR Plans aren\'t available on your account right now.',
        'ERR insert or update on table "blocks" violates foreign key constraint "blocks_blocked_id_fkey"']);
      await check('Plans: joins racing unfriends, blocks, deletes, account deletions and the tidy-up never deadlock',async()=>{
        const errors=[];
        const rounds=12;
        for(let round=0;round<rounds;round++){
          const {poster,guests}=await planPeople(`planrace${round}`,8);
          // A second plan, from guest 0, that the poster and guest 1 join, so the locks cross between two plans.
          await friend(db,guests[0],guests[1]);
          const id=await postPlan(poster);
          const other=await postPlan(guests[0]);
          // Pull up rows too, so both features' account-deletion locks run.
          await asUser(db,poster,tx=>tx.query("select send_pull_up($1,$2::uuid[],'Movie night','My place',null,$3)",[crypto.randomUUID(),[guests[0],guests[6]],poster]));
          for(const g of guests.slice(4,7))await joinPlan(g,id,true);
          const done=p=>p.then(()=>'ok',e=>`ERR ${e.message}`);
          const kind=round%4;
          const jobs=[
            ...guests.slice(0,4).map((g,k)=>joinPlan(g,id,k%2===0||round%2===0)),
            joinPlan(poster,other,true),joinPlan(guests[1],other,true),
            done(asUser(db,guests[4],tx=>tx.query('delete from friendships where $1 in (requester_id,addressee_id)',[poster]))),
            done(asUser(db,guests[5],tx=>tx.query('select block_user($1,$2)',[poster,guests[5]]))),
            // Guest 6 deletes their account while tapping "I'm in" again from a second phone.
            done(db.query('delete from auth.users where id=$1',[guests[6]])),joinPlan(guests[6],id,false),joinPlan(guests[6],other,true),
            joinPlan(guests[7],id,true),
          ];
          // At the same moment: the poster deletes the plan; or deletes their account (while joining the other one);
          // or guest 0 deletes theirs while deleting their own plan; or the tidy-up runs while two guests unfriend.
          if(kind===0)jobs.push(done(asUser(db,poster,tx=>tx.query('select delete_plan($1,$2)',[id,poster]))));
          if(kind===1)jobs.push(done(db.query('delete from auth.users where id=$1',[poster])));
          if(kind===2)jobs.push(done(db.query('delete from auth.users where id=$1',[guests[0]])),done(asUser(db,guests[0],tx=>tx.query('select delete_plan($1,$2)',[other,guests[0]]))));
          if(kind===3)jobs.push(done(db.query('select private.plan_tidy()')),done(asUser(db,guests[1],tx=>tx.query('delete from friendships where $1 in (requester_id,addressee_id)',[guests[0]]))));
          for(const r of await Promise.all(jobs))if(r.startsWith('ERR')&&!planRaceOk.has(r))errors.push(`round ${round}: ${r}`);
          for(const p of [id,other]){
            const left=await planCount(p);
            if(left)assert.equal(left.joined_count,left.joins,`round ${round}`);
            if(p===id&&kind<2)assert.equal(left,undefined,`round ${round}: deleted`);
            // The unfriended, blocked and deleted guests are taken off.
            if(p===id&&kind>=2){
              const ins=(await db.query('select user_id from plan_joins where plan_id=$1',[p])).rows.map(r=>r.user_id);
              for(const gone of [guests[4],guests[5],guests[6]])assert.ok(!ins.includes(gone),`round ${round}`);
            }
          }
          assert.equal((await db.query('select count(*)::int as n from private.plan_join_pushes where user_id=$1',[guests[6]])).rows[0].n,0,`round ${round}: the deleted account's lines are gone`);
        }
        assert.deepEqual(errors,[]);
        return {rounds};
      });
    }
    // See who's online 🟢 (20270108000000_online.sql). "I'm here" and turning the switch off at the same moment: the
    // switch always wins in the end – no saved time is ever left behind for someone whose switch is off – and many
    // "I'm here"s at once from one person keep one row. Saving the time is slowed down on purpose (0.1 s), so without
    // the per-person lock "I'm here" would save its time after the switch had already deleted it.
    if(includeFixes&&(await db.query("select to_regprocedure('public.i_am_here()') as f")).rows[0].f){
      const [person,pal]=await invitePeople('online',2);
      await friend(db,person,pal);
      const here=(id)=>asUser(db,id,tx=>tx.query('select i_am_here() as shown')).then(r=>r.rows[0].shown,e=>`ERR ${e.message}`);
      const setShow=(id,show)=>asUser(db,id,tx=>tx.query('select set_show_online($1,$2) as s',[show,id])).then(r=>r.rows[0].s,e=>`ERR ${e.message}`);
      const saved=async(id)=>(await db.query('select count(*)::int as n from private.last_seen where user_id=$1',[id])).rows[0].n;
      await check('See who\'s online: "I\'m here" racing the switch going off never leaves a time behind; parallel "I\'m here"s keep one row',async()=>{
        await pause('private.last_seen',true);
        const rounds=8;
        try{
          for(let round=0;round<rounds;round++){
            await setShow(person,true);
            await db.query('delete from private.last_seen where user_id=$1',[person]);
            const answers=await Promise.all([here(person),setShow(person,false),here(person)]);
            for(const a of answers)assert.ok(typeof a==='boolean',`round ${round}: ${a}`);
            assert.equal(await saved(person),0,`round ${round}: a time was left behind with the switch off`);
            const seen=(await asUser(db,pal,tx=>tx.query('select friend_id from friends_online()'))).rows;
            assert.deepEqual(seen,[],`round ${round}`);
          }
          await setShow(person,true);
          const many=await Promise.all(Array.from({length:12},()=>here(person)));
          assert.ok(many.every((a)=>a===true),JSON.stringify(many));
          assert.equal(await saved(person),1);
        }finally{await pause('private.last_seen',false);}
        return {rounds};
      });
    }
    // 📊 Group chat polls (20270107000000_group_polls.sql). Votes at the same moment all count and the totals stay
    // equal to the votes table; one person's parallel polls stop at 5 in 10 minutes; votes, polls and closing racing
    // people leaving, the group being deleted and accounts being deleted never wait for each other forever (leaving
    // keeps a vote; deleting an account deletes it).
    if(includeFixes){
      const pollPeople=async(label,n)=>{
        const [maker,...rest]=await invitePeople(label,n+1,{adult:false});
        for(const g of rest)await friend(db,maker,g);
        const grp=(await asUser(db,maker,tx=>tx.query("select create_peek_group('QA polls',$1::uuid[],current_date) as id",[rest]))).rows[0].id;
        return {maker,rest,grp};
      };
      const makePoll=(who,grp,options=['Pizza','Tacos','Sushi'],id=crypto.randomUUID())=>
        asUser(db,who,tx=>tx.query('select id from post_group_poll($1,$2,$3,$4::text[],$5)',[id,grp,'Where should we eat?',options,who])).then(()=>id);
      const votePoll=(who,id,pick)=>asUser(db,who,tx=>tx.query('select vote_group_poll($1,$2,$3) as r',[id,pick,who])).then(r=>r.rows[0].r,e=>`ERR ${e.message}`);
      const pollTotals=async id=>(await db.query(`select g.poll_counts,
        (select array_agg(coalesce((select count(*)::int from group_poll_votes v where v.message_id=g.id and v.choice=s.i),0) order by s.i)
           from generate_series(0,cardinality(g.poll_options)-1) s(i)) as real
        from group_messages g where g.id=$1`,[id])).rows[0];
      await check('Polls: 11 people voting, moving and taking back votes at the same moment keep the totals exact',async()=>{
        const {maker,rest,grp}=await pollPeople('pollvote',11);
        const id=await makePoll(maker,grp);
        await pause('group_poll_votes',true);
        const results=await Promise.all([maker,...rest].map((who,n)=>(async()=>{
          const out=[];for(const pick of [0,1,null,n%3])out.push(await votePoll(who,id,pick));return out;
        })()));
        await pause('group_poll_votes',false);
        const errors=results.flat().filter(r=>typeof r==='string');
        assert.deepEqual(errors,[]);
        const t=await pollTotals(id);
        assert.deepEqual(t.poll_counts,t.real);
        assert.deepEqual(t.poll_counts,[4,4,4]);
        return {counts:t.poll_counts};
      });
      await check('Polls: one person making 8 polls at once stops at exactly 5 in 10 minutes',async()=>{
        const {maker,grp}=await pollPeople('pollspam',1);
        await pause('group_messages',true);
        const all=await Promise.allSettled(Array.from({length:8},()=>makePoll(maker,grp)));
        await pause('group_messages',false);
        const refused=all.filter(x=>x.status==='rejected').map(x=>x.reason.message);
        assert.deepEqual(refused,Array(3).fill('Slow down! You\'ve made lots of polls – try again in a few minutes. 🙏'));
        assert.equal((await db.query('select count(*)::int as n from group_messages where sender_id=$1 and poll_question is not null',[maker])).rows[0].n,5);
        assert.equal((await db.query("select count(*)::int as n from private.group_poll_log where user_id=$1 and kind='poll'",[maker])).rows[0].n,5);
        return {saved:5,refused:refused.length};
      });
      const pollRaceOk=new Set(['ERR Only people in this group can vote','ERR This poll is gone','ERR This poll is closed','ERR Please log in again',
        'ERR Only people in this group can make a poll','ERR Something went wrong – please try again.',
        // (Leaving a group that was just deleted, and a proof vote on a proof that just went with it.)
        'ERR This group is gone','ERR This proof is gone']);
      await check('Polls: votes, new polls and closing racing leaving, removals, group and account deletions never deadlock',async()=>{
        const errors=[];
        const rounds=12;
        for(let round=0;round<rounds;round++){
          const {maker,rest,grp}=await pollPeople(`pollrace${round}`,8);
          // Two polls, so the locks cross between them, and a group dare proof, so the proof locks run too.
          const first=await makePoll(maker,grp);
          const second=await makePoll(rest[0],grp,['Yes','No']);
          const dare=(await asUser(db,maker,tx=>tx.query("insert into group_messages(group_id,sender_id,kind,body) values($1,$2,'dare','Jump') returning id",[grp,maker]))).rows[0].id;
          const proof=(await asUser(db,rest[1],tx=>tx.query("insert into group_messages(group_id,sender_id,kind,dare_id,media_path,media_type) values($1,$2,'proof',$3,$4,'photo') returning id",[grp,rest[1],dare,`${rest[1]}/group/poll-race-${round}.jpg`]))).rows[0].id;
          for(const who of rest.slice(2,6)){await votePoll(who,first,1);await votePoll(who,second,0);}
          await asUser(db,rest[2],tx=>tx.query('select vote_group_proof($1,true,$2)',[proof,rest[2]]));
          const done=p=>p.then(()=>'ok',e=>`ERR ${e.message}`);
          const kind=round%4;
          const jobs=[
            ...rest.slice(2,8).map((who,k)=>votePoll(who,k%2?first:second,k%2)),
            votePoll(maker,second,1),votePoll(rest[0],first,2),
            // rest[3] leaves while voting again; rest[4] is taken out by the maker; rest[5] deletes their account while
            // voting from a second phone; rest[6] makes a poll while leaving.
            done(asUser(db,rest[3],tx=>tx.query('select leave_peek_group($1)',[grp]))),votePoll(rest[3],first,0),
            done(asUser(db,maker,tx=>tx.query('delete from peek_group_members where group_id=$1 and user_id=$2',[grp,rest[4]]))),
            done(db.query('delete from auth.users where id=$1',[rest[5]])),votePoll(rest[5],second,1),
            done(makePoll(rest[6],grp)),done(asUser(db,rest[6],tx=>tx.query('select leave_peek_group($1)',[grp]))),
            done(asUser(db,rest[2],tx=>tx.query('select vote_group_proof($1,false,$2)',[proof,rest[2]]))),
          ];
          // At the same moment: the maker closes their poll and deletes the group; or deletes their account; or rest[0]
          // deletes their own poll and then their account; or the maker deletes the group while someone makes a poll.
          if(kind===0)jobs.push(done(asUser(db,maker,tx=>tx.query('select close_group_poll($1,$2)',[first,maker]))),done(asUser(db,maker,tx=>tx.query('select delete_peek_group($1)',[grp]))));
          if(kind===1)jobs.push(done(db.query('delete from auth.users where id=$1',[maker])));
          if(kind===2)jobs.push(done(asUser(db,rest[0],tx=>tx.query('delete from group_messages where id=$1',[second]))),done(db.query('delete from auth.users where id=$1',[rest[0]])));
          if(kind===3)jobs.push(done(makePoll(rest[7],grp)),done(asUser(db,maker,tx=>tx.query('select delete_peek_group($1)',[grp]))));
          for(const r of await Promise.all(jobs))if(typeof r==='string'&&r.startsWith('ERR')&&!pollRaceOk.has(r))errors.push(`round ${round}: ${r}`);
          for(const p of [first,second]){
            const t=await pollTotals(p);
            // (A closed poll keeps its totals even when a voter deletes their account, so only open ones are compared.)
            if(t&&!(await db.query('select poll_closed_at from group_messages where id=$1',[p])).rows[0].poll_closed_at)assert.deepEqual(t.poll_counts,t.real,`round ${round}`);
            if(kind===0||kind===3)assert.equal(t,undefined,`round ${round}: the group is gone`);
            if(kind===1&&p===first)assert.equal(t,undefined,`round ${round}: the maker's poll is gone`);
          }
          // Nobody who deleted their account still has a vote (people who left or were taken out keep theirs).
          const stray=(await db.query(`select count(*)::int as n from group_poll_votes v join group_messages g on g.id=v.message_id
            where g.group_id=$1 and not exists (select 1 from profiles p where p.id=v.user_id)`,[grp])).rows[0].n;
          assert.equal(stray,0,`round ${round}`);
        }
        assert.deepEqual(errors,[]);
        return {rounds};
      });
    }
    // Followers and following (20270202000000_follows.sql): the App Store app (friendships) and the new follow
    // functions lock the same two people in the same order (pair lock, then their friendship row, then their
    // follows), so nobody waits for somebody who waits for them. Short pauses widen the moments that used to
    // deadlock. Afterwards: friends exactly when both follow each other.
    if(includeFixes){
      let made=0;
      const people=async(n)=>{const out=[];for(let i=0;i<n;i++){made++;const id=(await db.query("insert into auth.users(email,raw_user_meta_data) values($1,$2) returning id",[`qa-follow-${made}@example.invalid`,{username:`qa_follow_${made}`,display_name:`QA F${made}`}])).rows[0].id;
        await db.query("insert into age_checks(user_id,birthday,blocked) values($1,current_date-interval '30 years',false) on conflict (user_id) do update set birthday=excluded.birthday,blocked=false",[id]);out.push(id);}return out;};
      const as=(id,sql,args=[])=>asUser(db,id,tx=>tx.query(sql,args));
      const later=(ms,fn)=>new Promise(r=>setTimeout(r,ms)).then(fn);
      const settle=async(jobs)=>(await Promise.allSettled(jobs)).filter(x=>x.status==='rejected').map(x=>x.reason.message);
      await db.exec(`create or replace function private.qa_follow_pause() returns trigger language plpgsql as $$ begin perform pg_sleep(0.2); return coalesce(new,old); end; $$;`);
      const withPause=async(when,table,fn)=>{await db.exec(`create trigger a_qa_follow_pause ${when} on ${table} for each row execute function private.qa_follow_pause()`);try{return await fn();}finally{await db.exec(`drop trigger a_qa_follow_pause on ${table}`);}};
      const outOfStep=async(ids)=>(await db.query(`select
          (select count(*)::int from friendships f where f.status='accepted' and f.requester_id=any($1::uuid[])
            and not (private.follows(f.requester_id,f.addressee_id) and private.follows(f.addressee_id,f.requester_id))) +
          (select count(*)::int from follows a join follows b on a.follower_id=b.followee_id and a.followee_id=b.follower_id
            where a.status='accepted' and b.status='accepted' and a.follower_id=any($1::uuid[]) and not private.are_friends(a.follower_id,a.followee_id)) as n`,[ids])).rows[0].n;
      await check('Follows: an App Store app Accept racing an unfollow never deadlocks',async()=>{
        const ids=await people(16);const pairs=[];for(let i=0;i<16;i+=2)pairs.push([ids[i],ids[i+1]]);
        for(const [a,b] of pairs){await db.query('update profiles set is_private=true where id=$1',[b]);await as(a,'select send_friend_request($1)',[b]);}
        const errors=await withPause('after update','friendships',()=>settle(pairs.flatMap(([a,b])=>[
          as(b,"select respond_to_friend_request((select id from friendships where requester_id=$1 and addressee_id=$2),true)",[a,b]),
          later(50,()=>as(a,'select unfollow($1,$2)',[b,a]))])));
        assert.deepEqual(errors,[]);assert.equal(await outOfStep(ids),0);
        const left=(await db.query("select count(*)::int as n from follows where follower_id=any($1::uuid[]) and status='accepted'",[ids])).rows[0].n;
        return {pairs:pairs.length,acceptedFollowsLeft:left};
      });
      await check('Follows: an App Store app Add racing a follow back never deadlocks and makes friends once',async()=>{
        const ids=await people(20);const pairs=[];for(let i=0;i<20;i+=2)pairs.push([ids[i],ids[i+1]]);
        for(const [c,d] of pairs)await as(d,'select follow($1,$2)',[c,d]);
        const errors=await withPause('before insert','follows',()=>settle(pairs.flatMap(([c,d])=>[
          as(d,'select send_friend_request($1)',[c]),as(c,'select follow($1,$2)',[d,c])])));
        assert.deepEqual(errors,[]);
        for(const [c,d] of pairs)assert.equal((await db.query('select private.are_friends($1,$2) as r',[c,d])).rows[0].r,true);
        assert.equal((await db.query('select count(*)::int as n from friendships where requester_id=any($1::uuid[])',[ids])).rows[0].n,pairs.length);
        assert.equal(await outOfStep(ids),0);return {pairs:pairs.length};
      });
      await check('Follows: an App Store app Remove friend racing an unfollow never deadlocks',async()=>{
        const ids=await people(16);const pairs=[];for(let i=0;i<16;i+=2)pairs.push([ids[i],ids[i+1]]);
        for(const [a,b] of pairs){await as(a,'select follow($1,$2)',[b,a]);await as(b,'select follow($1,$2)',[a,b]);}
        const errors=await withPause('after delete','follows',()=>settle(pairs.flatMap(([a,b])=>[
          as(a,'select unfollow($1,$2)',[b,a]),
          later(50,()=>as(b,'delete from friendships where (requester_id=$1 and addressee_id=$2) or (requester_id=$2 and addressee_id=$1)',[a,b]))])));
        assert.deepEqual(errors,[]);assert.equal(await outOfStep(ids),0);
        assert.equal((await db.query('select count(*)::int as n from friendships where requester_id=any($1::uuid[])',[ids])).rows[0].n,0);
        return {pairs:pairs.length};
      });
      await check('Follows: a block racing a follow or a follow request never leaves a follow behind',async()=>{
        const ids=await people(24);const pairs=[];for(let i=0;i<24;i+=2)pairs.push([ids[i],ids[i+1]]);
        // Half the people blocking have a private account (the follow is a request), half a public one.
        for(const [x] of pairs.slice(0,6))await db.query('update profiles set is_private=true where id=$1',[x]);
        const errors=await withPause('before insert','follows',()=>settle(pairs.flatMap(([x,y],i)=>[
          later(i%2?0:60,()=>as(y,'select follow($1,$2)',[x,y])),
          later(i%2?60:0,()=>as(x,'select block_user($1,$2)',[y,x]))])));
        assert.deepEqual(errors.filter(e=>!/You cannot follow this user/.test(e)),[]);
        const left=(await db.query('select count(*)::int as n from follows where follower_id=any($1::uuid[]) or followee_id=any($1::uuid[])',[ids])).rows[0].n;
        assert.equal(left,0);return {pairs:pairs.length,refused:errors.length};
      });
      await db.exec('drop function private.qa_follow_pause()');
    }
    await pool.end();pools=pools.filter(p=>p!==pool);
  }
  await admin.end();
  await writeFile(output,JSON.stringify({engine:'PostgreSQL 16, independent TCP sessions, loopback only',reports},null,2));
  console.log(`Results: ${output}`);
  if(reports.some(r=>r.environment==='qa_fixed'&&!r.passed))process.exitCode=1;
} finally {
  await Promise.all(pools.map(p=>p.end().catch(()=>{})));
  if(server){await run(exe('pg_ctl'),['-D',resolve(root,'cluster'),'-m','fast','-w','stop']).catch(()=>server.kill());}
}

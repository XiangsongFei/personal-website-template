import subprocess as sp,uuid,os,time,secrets
from pathlib import Path
name='ecv345-'+uuid.uuid4().hex[:10]
image='postgres:17.12-bookworm'
def docker(*a,input='',env=None):
 return sp.run(['docker',*a],env=env,text=True,input=input,stdout=sp.PIPE,check=True,timeout=150).stdout.strip()
def ready():
 for _ in range(40):
  if docker('exec',name,'sh','-c','if test "$(cat /proc/1/comm)" = postgres && pg_isready -q -U postgres; then echo yes; else echo waiting; fi')=='yes':return
  time.sleep(.5)
 raise RuntimeError('database not ready')
def sql(s):return docker('exec','-i',name,'psql','-X','-U','postgres','-Atq','-v','ON_ERROR_STOP=1',input=s)
def file(f):return Path(f+'.sql').read_text()
print('local only',docker('image','inspect',image,'--format','{{.Id}}'),flush=True)
docker('run','--pull=never','--network=none','-d','--name',name,'-e','POSTGRES_PASSWORD',image,env=dict(os.environ,POSTGRES_PASSWORD=secrets.token_urlsafe(32)))
try:
 ready()
 up=file('up');assert up.count('clock_timestamp()')==1
 sim=up.replace('clock_timestamp()','fixture.now()')
 sql(file('fixture')+sim+file('exercise'))
 # Restart the database process within the disposable container.
 docker('restart',name)
 ready()
 assert sql("select count(*) from cv_contact_candidate.events")!='0'
 sql(file('resume'))
 count=sql('select count(*) from cv_contact_candidate.events')
 sql(file('down'))
 assert sql("select count(*) from pg_proc where pronamespace='cv_contact_candidate'::regnamespace and proname='transition'")=='0'
 sql(up)
 assert sql('select count(*) from cv_contact_candidate.events')==count
 print('PASS rollback and re-upgrade with retained history',count)
finally:
 print('removed isolated container',docker('rm','-f',name))

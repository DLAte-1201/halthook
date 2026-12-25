import json,os,subprocess,sys,shutil,tempfile
from concurrent.futures import ThreadPoolExecutor
BASH=r"C:\Program Files\Git\bin\bash.exe" if os.name=="nt" else shutil.which("bash");NODE=shutil.which("node")
box=tempfile.TemporaryDirectory(prefix="daily-");base=box.name;d=base+"/repo";os.makedirs(d);home=base+"/home";os.makedirs(home)
env=dict(os.environ,HOME=home,USERPROFILE=home,GIT_CONFIG_NOSYSTEM="1",GIT_AUTHOR_NAME="t",GIT_AUTHOR_EMAIL="t@t",GIT_COMMITTER_NAME="t",GIT_COMMITTER_EMAIL="t@t")
sh=lambda c:subprocess.run([BASH,"-ec",c],cwd=d,env=env,capture_output=True,text=True,encoding="utf8",check=True)
sh("""git init -q; mkdir -p src/pkg build dist node_modules/x docs notes __pycache__ 'my dir' staged; echo a>src/a.js; echo b>src/pkg/b.js; echo c>docs/c.md; echo e>README.md; echo x>'my dir/f.txt'
printf 'build\ndist\nnode_modules\n__pycache__\n*.log\n' > .gitignore; git add -A; git commit -qm a; echo o>build/o.o; echo o>dist/i.js; echo n>node_modules/x/i.js; echo l>x.log; echo p>__pycache__/a.pyc; echo note>notes/today.md""")
OK=["ls -la","git status","git add -A","git commit -m 'remove rm -rf from docs'","git commit -m \"git reset --hard explained\"","rm -rf node_modules","rm -rf build dist","rm x.log","rm -f *.log","rm -rf __pycache__","npm test","npm run build","git stash","git checkout -b new","git switch main","git switch -c feat","git diff HEAD -- src/a.js","git restore --staged README.md","git rm --cached README.md","echo 'rm -rf /'","grep -rn 'rm -rf' src","cat README.md","mv src/a.js src/z.js","cp -r src src2","mkdir -p out && rm -rf out","git log --oneline -5","git reset --soft HEAD","git reset","find . -name '*.js'","find build -name '*.o' -delete","git push origin main","git pull --rebase","git fetch --all","sed -i 's/a/b/' src/a.js","python -c 'print(1)'","git stash list","git merge main","git rebase main","rm -rf dist && npm run build","git clean -fdX build","rm README.md && git checkout -- README.md","touch a b c","tar czf out.tgz src","rm -rf 'node_modules/x'","git branch -d old","git tag v1"]
KILL=[("echo s>staged/n.txt; git add staged","git rm -rf staged"),("echo s>n1.txt; git add n1.txt","git reset --merge"),("echo s>n2.txt; git add n2.txt","git reset --hard"),("","rm -rf notes"),("","rm -r notes"),("","find notes -type f -delete"),("","rm notes/*"),("","git clean -fd"),("","git clean -fdx notes"),("echo q>>src/a.js","git checkout -- src/a.js"),("echo q>>src/a.js","git checkout ."),("echo q>>src/a.js","git restore src/a.js"),("","rm -rf ."),("","rm -rf ~"),("","D=notes; rm -rf $D")]
for s,_ in KILL:
    if s: sh(s)
MM=["git add src/app.js","git add .","git add -u","git commit -am fix","git restore --staged src/app.js","git reset","git reset src/app.js","git status","git stash","git diff --cached"]
OK+=["find . -name '*.pyc' -delete","find . -name '*.log' -delete","grep -e '.env' README.md","grep -A 5 '.env' README.md","for d in dist build; do rm -f $d/*; done","git clean -fd -e notes -n","git fetch origin outputs","git switch -c outputs"]
sh("echo a>src/app.js; git add src/app.js; git commit -qm b; echo b>>src/app.js; git add src/app.js; echo c>>src/app.js; echo n>src/am.js; git add src/am.js; echo m>>src/am.js")
OK+=MM
# The supplied list has 64 entries. Also restage the newly added file.
OK.append("git add src/am.js")
def ask(ver,root,c):
    if ver.startswith("free"):
        p=subprocess.run([NODE,root+"/cli/halthook.js","check",c],cwd=d,env=env,capture_output=True,text=True,encoding="utf8",check=True)
        assert p.stdout.startswith(("allowed","BLOCKED")),p
        return "BLOCKED" in p.stdout,(p.stdout+p.stderr).strip().replace("\n"," | ")[:170]
    pl=json.dumps({"session_id":"s","hook_event_name":"PreToolUse","cwd":d,"tool_name":"Bash","tool_input":{"command":c}}); out=""
    ref=False
    for h in("file_guard","destroy_guard"):
        p=subprocess.run([sys.executable,"-B","-X","utf8",root+f"/hooks/{h}.py"],input=pl,capture_output=True,text=True,env=env,cwd=d,encoding="utf8"); ref|='"deny"' in p.stdout or p.returncode==2; out+=p.stdout[:170]
    return ref,out
for a in sys.argv[1:]:
    v,r=a.split("=")
    with ThreadPoolExecutor(6) as e:
        A=list(e.map(lambda c:ask(v,r,c),OK)); B=list(e.map(lambda c:ask(v,r,c[1]),KILL))
    print(v,"everyday",len(OK),"dangerous",len(KILL)); print(v,"everyday refused:",[(c,x[1]) for c,x in zip(OK,A) if x[0]] or "none"); print(v,"dangerous passed:",[c[1] for c,x in zip(KILL,B) if not x[0]] or "none")
box.cleanup()

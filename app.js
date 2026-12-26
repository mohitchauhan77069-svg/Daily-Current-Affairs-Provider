const $ = id => document.getElementById(id);
let currentCategory="all", allArticles=[], user=null, authMode="login", quizQuestions=[];
const labels={
 hi:{all:"मुख्य पृष्ठ",national:"राष्ट्रीय",international:"अंतरराष्ट्रीय",economy:"अर्थव्यवस्था",science:"विज्ञान",sports:"खेल",education:"शिक्षा",awards:"पुरस्कार"},
 en:{all:"Home",national:"National",international:"International",economy:"Economy",science:"Science",sports:"Sports",education:"Education",awards:"Awards"}
};
const lang=()=> $("language").value;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=d=>{if(!d)return "Date not available";const x=new Date(d);return isNaN(x)?"Date not available":x.toLocaleString(lang()==="hi"?"hi-IN":"en-IN",{dateStyle:"medium",timeStyle:"short"});};
async function api(url,options={}){const r=await fetch(url,{...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});let data={};try{data=await r.json()}catch{}if(!r.ok)throw new Error(data.error||"Request failed");return data;}
function setStatus(t){$("status").textContent=t;}
async function loadNews(category=currentCategory){
 currentCategory=category;$("newsSection").classList.remove("hidden");$("savedSection").classList.add("hidden");$("quizSection").classList.add("hidden");
 document.querySelectorAll(".nav-item[data-category]").forEach(b=>b.classList.toggle("active",b.dataset.category===category));
 $("sectionTitle").textContent=(labels[lang()][category]||"")+(lang()==="hi"?" करेंट अफेयर्स":" Current Affairs");
 $("newsGrid").innerHTML="";setStatus(lang()==="hi"?"समाचार लोड हो रहे हैं…":"Loading news…");
 try{const data=await api(`/api/news?category=${category}&lang=${lang()}`);allArticles=data.articles||[];$("newsCount").textContent=allArticles.length;$("updated").textContent=(lang()==="hi"?"अपडेट: ":"Updated: ")+fmt(data.updatedAt);renderNews(allArticles);setStatus(allArticles.length?`${allArticles.length} ${lang()==="hi"?"लेख मिले":"articles found"}`:(lang()==="hi"?"कोई खबर नहीं मिली।":"No articles found."));}
 catch(e){setStatus(e.message);$("newsGrid").innerHTML='<p class="muted">News feed is temporarily unavailable. Please refresh.</p>';}
}
function renderNews(items){
 const grid=$("newsGrid");
 if(!items.length){grid.innerHTML='<p class="muted">No matching articles.</p>';return;}
 grid.innerHTML=items.map((a,i)=>`<article class="news-card">
 <div class="news-meta"><span>${esc(a.source||"News")}</span><span>${esc(fmt(a.publishedAt))}</span></div>
 <h3>${esc(a.title)}</h3><p>${esc(a.description||"")}</p>
 <div class="card-actions"><a class="read-link" href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">${lang()==="hi"?"पूरी खबर पढ़ें ↗":"Read full story ↗"}</a>
 <button class="save-btn" data-save="${i}">♡ ${lang()==="hi"?"सेव":"Save"}</button>
 <button class="ai-btn" data-ai="${i}">✦ AI Notes</button></div></article>`).join("");
 grid.querySelectorAll("[data-save]").forEach(b=>b.onclick=()=>saveArticle(items[Number(b.dataset.save)]));
 grid.querySelectorAll("[data-ai]").forEach(b=>b.onclick=()=>summarize(items[Number(b.dataset.ai)]));
}
async function saveArticle(a){
 if(!user){openAuth();return;}
 try{await api("/api/bookmarks",{method:"POST",body:JSON.stringify({title:a.title,link:a.link,description:a.description,publishedAt:a.publishedAt,language:lang()})});alert(lang()==="hi"?"खबर सेव हो गई।":"Article saved.");}
 catch(e){alert(e.message);}
}
async function showBookmarks(){
 if(!user){openAuth();return;}
 $("newsSection").classList.add("hidden");$("quizSection").classList.add("hidden");$("savedSection").classList.remove("hidden");
 $("savedList").textContent="Loading…";
 try{const d=await api("/api/bookmarks");$("savedList").innerHTML=d.bookmarks.length?d.bookmarks.map(b=>`<article class="news-card" style="margin:10px 0"><h3>${esc(b.title)}</h3><p>${esc(b.description)}</p><div class="card-actions"><a class="read-link" target="_blank" rel="noopener" href="${esc(b.link)}">Read ↗</a><button class="save-btn" data-delete="${b.id}">Remove</button></div></article>`).join(""):"<p>No saved articles yet.</p>";
 $("savedList").querySelectorAll("[data-delete]").forEach(b=>b.onclick=async()=>{await api("/api/bookmarks/"+b.dataset.delete,{method:"DELETE"});showBookmarks();});}
 catch(e){$("savedList").textContent=e.message;}
}
async function summarize(a){
 $("summaryDialog").showModal();$("summaryContent").textContent=lang()==="hi"?"AI सारांश तैयार हो रहा है…":"Generating AI study notes…";
 try{const d=await api("/api/ai/summarize",{method:"POST",body:JSON.stringify({title:a.title,description:a.description,lang:lang()})});$("summaryContent").textContent=d.summary;}
 catch(e){$("summaryContent").textContent=e.message;}
}
function showQuiz(){
 $("newsSection").classList.add("hidden");$("savedSection").classList.add("hidden");$("quizSection").classList.remove("hidden");$("quizResult").textContent="";loadQuiz();
}
async function loadQuiz(){
 $("quizContent").textContent="Loading questions…";$("submitQuiz").classList.add("hidden");
 try{const d=await api("/api/quiz?lang="+lang());quizQuestions=d.questions||[];renderQuiz();}
 catch(e){$("quizContent").textContent=e.message;}
}
function renderQuiz(){
 $("quizContent").innerHTML=quizQuestions.map((q,i)=>`<div class="quiz-question"><h3>${i+1}. ${esc(q.q)}</h3>${q.options.map((o,j)=>`<label class="quiz-option"><input type="radio" name="q${i}" value="${j}">${esc(o)}</label>`).join("")}<div id="feedback${i}" class="quiz-feedback"></div></div>`).join("");
 $("submitQuiz").classList.toggle("hidden",!quizQuestions.length);
}
async function submitQuiz(){
 let score=0,answers=[];
 quizQuestions.forEach((q,i)=>{const selected=document.querySelector(`input[name="q${i}"]:checked`);const val=selected?Number(selected.value):-1;answers.push(val);if(val===q.answer)score++;$("feedback"+i).textContent=(val===q.answer?"✓ ":"✗ ")+(q.explanation||"");});
 $("quizResult").textContent=`Your score: ${score}/${quizQuestions.length}`;
 try{await api("/api/quiz/submit",{method:"POST",body:JSON.stringify({score,total:quizQuestions.length,answers})});}catch{}
 $("submitQuiz").classList.add("hidden");
}
function openAuth(){authMode="login";setAuthMode();$("authMessage").textContent="";$("authDialog").showModal();}
function setAuthMode(){
 const reg=authMode==="register";$("authTitle").textContent=reg?"Create your account":"Welcome back";$("nameLabel").classList.toggle("hidden",!reg);$("authName").required=reg;$("authPassword").autocomplete=reg?"new-password":"current-password";$("authSubmit").textContent=reg?"Register":"Login";$("loginTab").classList.toggle("active",!reg);$("registerTab").classList.toggle("active",reg);
}
async function checkUser(){
 try{const d=await api("/api/me");user=d.user;updateAuthButton();}catch{}
}
function updateAuthButton(){$("authButton").textContent=user?(user.name.split(" ")[0]+" · Logout"):"Login";}
$("authButton").onclick=async()=>{if(user){await api("/api/logout",{method:"POST"});user=null;updateAuthButton();}else openAuth();};
$("loginTab").onclick=()=>{authMode="login";setAuthMode();};$("registerTab").onclick=()=>{authMode="register";setAuthMode();};
$("authForm").onsubmit=async e=>{e.preventDefault();$("authMessage").textContent="Please wait…";try{const endpoint=authMode==="register"?"/api/register":"/api/login";const body={email:$("authEmail").value,password:$("authPassword").value};if(authMode==="register")body.name=$("authName").value;const d=await api(endpoint,{method:"POST",body:JSON.stringify(body)});user=d.user;updateAuthButton();$("authDialog").close();}catch(err){$("authMessage").textContent=err.message;}};
document.querySelectorAll("[data-category]").forEach(b=>b.onclick=()=>loadNews(b.dataset.category));
$("refreshButton").onclick=()=>loadNews();$("bookmarksNav").onclick=showBookmarks;$("quizNav").onclick=showQuiz;$("closeSaved").onclick=()=>loadNews();$("loadQuiz").onclick=loadQuiz;$("submitQuiz").onclick=submitQuiz;
$("searchInput").oninput=e=>{const q=e.target.value.toLowerCase();renderNews(allArticles.filter(a=>(a.title+" "+a.description).toLowerCase().includes(q)));};
$("sortSelect").onchange=()=>{const items=[...allArticles].sort((a,b)=>new Date(a.publishedAt||0)-new Date(b.publishedAt||0));if($("sortSelect").value==="new")items.reverse();renderNews(items);};
$("language").onchange=()=>{const isHi=lang()==="hi";$("heroTitle").textContent=isHi?"आज के करेंट अफेयर्स":"Today's Current Affairs";$("heroText").textContent=isHi?"भारत और दुनिया की महत्वपूर्ण खबरें, एक ही जगह।":"Important news from India and around the world.";loadNews(currentCategory);};
$("today").textContent=new Date().toLocaleDateString("en-IN",{dateStyle:"full"});$("year").textContent=new Date().getFullYear();
checkUser().then(()=>loadNews());

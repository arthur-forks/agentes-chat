/** Text, not code this package runs: scripts of ours that go into an isolated page (`isolated-page.ts`). */

/**
 * Run first in an isolated page (a script for its `<head>`): in-memory stand-ins for `localStorage`, `sessionStorage`
 * and `document.cookie`. With no storage of its own, a page that touches them threw before drawing anything. What the
 * page does after it stays as it wrote it.
 */
export const STORAGE_STANDINS = `<script>(function(){
function mem(){var d={};return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v)},removeItem:function(k){delete d[String(k)]},clear:function(){d={}},key:function(i){var k=Object.keys(d)[i];return k===undefined?null:k},get length(){return Object.keys(d).length}}}
["localStorage","sessionStorage"].forEach(function(n){try{void window[n].length}catch(e){try{Object.defineProperty(window,n,{value:mem(),configurable:true})}catch(_){}}});
try{void document.cookie}catch(e){try{Object.defineProperty(document,"cookie",{get:function(){return""},set:function(){},configurable:true})}catch(_){}}
})();</script>`;

/**
 * Starts an app's page with what `agentesKit.open` takes. The page's script stands right before this one, held as text:
 * once the frame's own `load` has been told outside it, it runs and what it left is drawn.
 */
export const OPEN_WHEN_LOADED = `(function (start) {
var held = document.currentScript.previousElementSibling;
addEventListener("load", function () { setTimeout(function () {
var own = document.createElement("script"); own.text = held.text; held.replaceWith(own); agentesKit.open(start);
}); });
})`;

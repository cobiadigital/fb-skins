// ==UserScript==
// @name         FB Skins – Marketplace & Events
// @namespace    cobiadigital.fbskins
// @version      0.1.0
// @description  Friendlier Facebook Marketplace and Events in Safari: a big-button filter panel (dates, price, condition, sort), saved searches with NEW badges synced to your FB Skins Worker, ads hidden or marked, and no bouncing into the Facebook app
// @match        https://www.facebook.com/*
// @match        https://m.facebook.com/*
// @match        https://web.facebook.com/*
// @run-at       document-start
// @grant        GM.xmlHttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// ==/UserScript==

(function () {
    'use strict';

    const VERSION = '0.1.0';


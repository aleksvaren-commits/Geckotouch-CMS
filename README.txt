Geckotouch CMS Player — viewport initialization fix

Replace the existing EXE/player.html with this player.html in the server/application source package.

Changes:
1. Calls fit() on the next animation frame after the player canvas and zones are rendered.
2. Recalculates fit on window resize, orientation changes, fullscreen changes, and visualViewport resize/scroll.

This fixes the observed initial placement at left:50%; top:50% without the centering/scaling transform.

After replacement, restart/redeploy the Geckotouch CMS server/application and test /player in a normal (non-fullscreen) browser window, then on the Android panel.

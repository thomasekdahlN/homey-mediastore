Media Store is a flexible media archive for Homey. Store images and text/log files from your Flows (or upload them directly in the app), organise them in nested folders, browse and manage them in a rich settings screen, and let the app clean up automatically by age, file count, folder size or when device storage runs low.

It is built for real-world camera scenarios: archive door-camera snapshots, capture security-camera images when an alarm goes off, and push the picture (or a direct link to it) to your phone.

PURPOSE

The main purpose of Media Store is to use Homey's small internal storage as efficiently as possible, without complex setups with external storage such as SMB, FTP, SFTP, Google Drive or OneDrive. We want to keep it simple and always working, and automatic cleanup routines keep the storage from filling up. If you want to store files somewhere other than on your Homey, look for another app.

GETTING STARTED

1. Open the app settings to create a folder (for example: cameras/front_door).
2. In a Flow, add the "Save image" action and drop in an image token.
3. Set per-folder cleanup rules in the settings screen.

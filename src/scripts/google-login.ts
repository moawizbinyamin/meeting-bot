/**
 * One-time Google login for the meeting bot.
 * Opens Chrome with the saved profile — sign in manually, then close the window.
 */
import readline from 'readline';
import {
  getGoogleProfileDir,
  isGoogleSignedIn,
  launchGoogleBrowserForLogin,
} from '../simple/googleProfile';

const waitForEnter = () =>
  new Promise<void>((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('\nPress Enter after you have finished signing in (or to exit)... ', () => {
      rl.close();
      resolve();
    });
  });

async function main() {
  const profileDir = getGoogleProfileDir();
  console.log('\n=== Google login for Meeting Bot ===\n');
  console.log('Profile folder:', profileDir);
  console.log('\nSteps:');
  console.log('  1. A Chrome window will open');
  console.log('  2. Sign in with your bot Google account (email + password + 2FA if asked)');
  console.log('  3. When you see Gmail or your Google account page, you are done');
  console.log('  4. Press Enter in this terminal, then close the browser\n');

  const browser = await launchGoogleBrowserForLogin();
  const page = await browser.newPage();

  await page.goto('https://accounts.google.com/', { waitUntil: 'load', timeout: 60000 });

  if (await isGoogleSignedIn(page)) {
    console.log('\n✓ This profile is already signed in to Google.');
    await waitForEnter();
    await browser.close();
    process.exit(0);
  }

  console.log('\n→ Sign in in the Chrome window now...\n');

  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    if (await isGoogleSignedIn(page)) {
      console.log('\n✓ Google sign-in detected. Session saved to:', profileDir);
      console.log('  You can start the bot with: npm start\n');
      await waitForEnter();
      await browser.close();
      process.exit(0);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  console.error('\nTimed out waiting for sign-in (10 min). Try again: npm run google:login\n');
  await browser.close();
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

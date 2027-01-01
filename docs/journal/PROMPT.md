Add a journal to Peekaboo. The app is called Peekaboo, never Glimpse.

Everything is already on the branch claude/peekaboo-journal:
- docs/journal/journal-design.html: the look I want. Open it in a browser and click through it before you write any code.
- docs/journal/journal-picture.png: a picture of the same look.
- A first version of the code (the newest commit on the branch). It has been tried in a browser with made-up data, never on a phone or with the real database. It has the OLD look. Keep how it works and replace how it looks.

Read CLAUDE.md and docs/HANDOFF.md first and follow them. Work on the branch claude/peekaboo-journal.

WHAT IT IS
Every person gets a notebook on their profile where they show what they're doing. They can:
1. Post something: a short post in a little old computer window, taped onto the page, with their picture, name, @username, date and time. It can have a photo.
2. Write on the page: handwriting straight on the paper.
3. Add a photo: a print held on with tape, with a few words under it.
For each one they pick who sees it: Friends (already picked), Everyone, or Only me. They can change or delete their own things, and report other people's.

HOW IT LOOKS AND MOVES (match journal-design.html)
- Closed: the notebook lies tilted on a dark desk, seen a bit from above, with a stretchy band, page edges and a ribbon hanging out. Nothing else is on the desk. The very first time, a paper welcome card sits with it, where you name the journal and pick a cover and handwriting.
- Opening: tap the book. It lifts off the desk and gets bigger while it turns to face you. Then the cover swings open on its left side. About 1.25 seconds, one smooth move. Closing plays it backwards. If the phone has "reduce motion" on, skip the move.
- Open: cream dotted paper with a leather edge. Every month starts on a new left page with its name big in handwriting. The ribbon lies down the middle and hangs out of the bottom.
- Under each taped thing: the day and a few words in handwriting, like "mon 28 finally!!".
- After the last thing, a dashed "+ add something" box.
- Turn pages by swiping or tapping the folded corners. The page really turns over. On a phone you see one page at a time and slide across to the other one.
- "Aa" in the top corner changes the look. Tap anything on a page to see it big, change its words or tear it out.
- Eight covers: Plum leather, Midnight leather, Pink leather, Teal leather, Denim cloth, Forest cloth, School marble, Old computer. Peekaboo eyes are pressed into the leather and computer ones. The cloth and marble ones have a paper label.
- Each person picks their own cover, and everyone who opens their journal sees it. New journals start with Plum leather.
- Post windows use the "Classic mail" style. Handwriting is Kalam. Letters in the window are Inter. Copy the exact colors from journal-design.html.
- Draw everything yourself in code. Don't use any pictures, code, name or fonts from the "Little Wins" diary that gave me the idea.

WHAT TO DO
1. First bring in anything newer from the newest working branch. If something clashes, fix it by hand and don't undo newer work.
2. Rebuild the look in the app's own code (React Native). Don't put the web page inside the app. Don't add anything that needs a new App Store build. If something can't be done without one, tell me first.
3. Save each person's cover choice in the database. Only they can change it.
4. Add tests for the journal screens and the cover choice, then run every test. So far only the journal database tests and the profile page tests have been run with this code, and they pass. The full set has not been run.
5. Check these really work: "Only me" things never show to anyone else, "Friends" things never show to strangers, blocked people and private accounts are respected, photos lose their location info before upload, and deleting an account deletes its journal and photos.
6. Check it on a small phone and a big phone, with an empty journal, a very long note, no internet, and big text turned on.
7. Show me a short screen recording of the book opening, and pictures of the closed book, an open page, the add screen and the cover picker.

STOP AND ASK ME BEFORE you change the real database, update the real delete-account function, or publish anything. When I say yes, publish to the testing channel first, not to everyone.

Explain things to me in plain, simple words.

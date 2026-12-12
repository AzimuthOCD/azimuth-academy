// Common US first names for the PHI screen's name rule. Lowercase.
//
// Deliberately broad rather than exhaustive: the rule only fires when one of
// these is followed by a capitalized surname-shaped word, or follows "named" /
// "called" / "name is", so a longer list costs little in false positives. Add
// names here; do not loosen the rule in lib/phi-screen.js to compensate.
//
// Words that are also ordinary English and commonly capitalized at the start
// of a sentence in clinical writing (will, hope, grace, faith, joy, mark, may,
// june, april, august, art, bill, rose, summer, autumn, dawn, sky, river,
// chase, hunter, page) are LEFT OUT on purpose. "Will Exposure" and "Hope
// Remains" are sentence fragments an intern really writes; "Mark Davis" with
// "Mark" omitted is still caught by the "named" form and by the email, date and
// phone rules that usually travel with a real identifier.
export const FIRST_NAMES = new Set(`
aaron abigail adam adrian aidan aiden alan albert alejandro alex alexander
alexandra alexis alice alicia alison allison alyssa amanda amber amelia amy
ana andrea andrew angela angelica anna anne annie anthony antonio ariana
arianna ashley audrey austin ava avery bailey barbara beatrice ben benjamin
bethany betty beverly blake brad bradley brandon brenda brendan brian brianna
bridget brittany brooke bruce bryan caleb cameron camila carl carlos carmen
carol caroline carolyn carter catherine cecilia charles charlie charlotte chloe
chris christina christine christopher claire clara colin connor
courtney craig cristina crystal cynthia daisy dakota dale dalton damian daniel
daniela danielle david deborah debra denise dennis derek destiny diana diane
diego dominic donald donna dorothy dylan edward eileen elena eli elijah
elizabeth ella ellie emily emma eric erica erik erin esther ethan eva evan
evelyn fatima felix fernando frances francis frank gabriel gabriela gabriella
gabrielle gary gavin george gerald gianna gloria gregory hailey haley hannah
harold harper harry hayden heather helen henry holly ian isaac isabel isabella
isabelle isaiah jack jackson jacob jacqueline jada jaden jake james jamie jane
janet janice jared jasmine jason javier jayden jeffrey jenna jennifer jeremiah
jeremy jesse jessica joan joanna joel john johnny jonathan jordan jorge
jose joseph joshua josiah joyce juan judith judy julia julian juliana julie
justin kaitlyn karen katelyn katherine kathleen kathryn katie kayla keith
kelly kendra kenneth kevin kimberly kyle kylie laura lauren layla leah leo
leonardo liam lillian lily linda lindsey logan lucas lucy luis luke lydia
madeline madison maria mariah marie marilyn mario marisol martha martin mary
mason matthew maya megan melanie melissa mia michael michelle miguel mila
miranda molly morgan nancy naomi natalie nathan nathaniel nevaeh nicholas
nicole noah nolan nora olivia omar oscar owen paige pamela patricia patrick
paul paula peter philip priya rachel ralph raymond rebecca ricardo richard
riley robert roberto robin ronald ruby russell ruth ryan sabrina samantha
samuel sandra sara sarah savannah scott sean sebastian serenity sergio seth
shannon sharon shirley sierra sofia sophia sophie stella stephanie stephen
steven susan sydney tanya taylor teresa theodore theresa thomas timothy tracy
travis trevor tyler valentina valeria vanessa veronica victor victoria vincent
virginia walter wayne william wyatt xavier yolanda zachary zoe zoey
ahmed ali amir ana arjun deepa fatima hiroshi jun kenji lakshmi mei mohammed
muhammad raj ravi sanjay sunil wei xin yuki
`.trim().split(/\s+/));

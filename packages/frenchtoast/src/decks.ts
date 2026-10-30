// Secret words are always a single common noun. Basic words are everyday
// things a six-year-old could name; advanced words are trickier.

const BASIC = `
apple banana bed bicycle bird boat book bottle box bread bridge broom bucket butterfly cake camera candle car carrot
castle cat chair cheese chicken clock cloud coat cookie cow crayon crown cup dog doll door dragon drum duck egg
elephant feather fish flag flower fork frog giraffe glasses guitar hammer hat helicopter horse house ice kite knife
ladder lamp leaf lemon lion map mirror monkey moon mouse mushroom nose octopus orange owl paint pancake pencil penguin
piano pig pillow pizza plane potato pumpkin rabbit rain rainbow ring robot rocket sandwich scissors shark sheep shoe
snail snake snowman sock spider spoon star sun table teapot telephone television tent tiger toothbrush tractor train
tree truck turtle umbrella volcano watch whale window worm zebra
`;

const ADVANCED = `
accordion airbag anchor antenna anvil aquarium avalanche backpack badge balcony barcode battery beard beehive blender
blizzard boomerang bracelet calendar canoe cactus cathedral chandelier chimney compass confetti coral cushion dentist
diamond dinosaur doorbell eclipse elevator escalator eyebrow fireplace fireworks fossil fountain glacier glove gravity
hammock harbor headphones hourglass igloo jellyfish jigsaw kangaroo keyboard lantern lighthouse lobster locker magnet
mailbox marshmallow mattress microphone microscope mosquito museum necklace nest orchestra oven paperclip parachute
passport peacock pebble pirate planet popcorn postcard pyramid quicksand raccoon referee saddle satellite saxophone
scarecrow seesaw shadow skeleton skyscraper sloth sponge stapler submarine suitcase sundial swamp sweater tadpole
telescope thermometer thunder tornado trampoline treadmill trophy tuxedo vacuum vampire waffle wallet waterfall
wheelchair windmill wizard yacht
`;

const words = (s: string) => s.split(/\s+/).filter(Boolean);

export const NOUNS = { basic: words(BASIC), advanced: words(ADVANCED) } as const;

/** Qualities the Alien rates on the IS NOT ↔ IS track. */
export const HINTS = `
Alive|Fragile|Smelly|Heavy|Loud|Expensive|Soft|Hot|Cold|Wet|Shiny|Old|Fast|Sharp|Tasty|Dangerous|Colorful|Round|Tall|
Fuzzy|Sticky|Squishy|Bendy|Spiky|Hollow|Bouncy|Natural|Electronic|Wooden|Metal|Plastic|Edible|Wearable|Indoors|
Outdoors|In the kitchen|In the ocean|In the sky|Underground|At school|Bigger than you|Fits in a pocket|Comes in pairs|
Has legs|Has wheels|Has a face|Makes music|Glows|Floats|Flies|Grows|Spins|Breaks easily|Used every day|Scary|Cute|
Silly|Fancy|Royal|Ancient|Modern|Seasonal|Magical|Noisy at night|A gift|A tool|A toy|Gross|Comfy|Romantic|Sporty|Rare
`
  .split('|')
  .map((h) => h.trim())
  .filter(Boolean);

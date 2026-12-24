/**
 * Controls and cards: every shared primitive side by side, so the control
 * scale (32, 36, 40 px from `md`), the one card and the empty panels can be
 * judged in one look. DESIGN.md sections 4 to 6 hold the rules.
 *
 * The controls are the real ones with sample words. Nothing here is wired to
 * the store, and a press changes local state at most.
 */
import { useState, type ReactElement, type ReactNode } from 'react';

import { ChoiceChip } from '#app/components/choice-chip';
import { EmptyPanel } from '#app/components/empty-panel';
import { Figures } from '#app/components/figures';
import { IconTile } from '#app/components/icon-tile';
import { IntakeComposer } from '#app/components/intake/intake-composer';
import {
  CHIP_NEUTRAL,
  DATA_ROW_VALUE_CLASS,
  LIST_CARD_CLASS,
  LIST_CARD_ROW_CLASS,
  LIST_CARD_ROW_LINK_CLASS,
  LIST_INSET_CLASS,
} from '#app/components/list-row';
import { MacroBasisToggle } from '#app/components/macro-basis-toggle';
import { StatTile, STAT_FIGURE_CLASS, STAT_GRID_CLASS, STAT_UNIT_CLASS } from '#app/components/trends/stat-tile';
import { SectionEyebrow } from '#app/components/typography';
import { Badge } from '#app/components/ui/badge';
import { Button } from '#app/components/ui/button';
import { Card as AppCard, CardContent, CardDescription, CardHeader, CardTitle } from '#app/components/ui/card';
import { Input } from '#app/components/ui/input';
import { Label } from '#app/components/ui/label';
import { NativeSelect } from '#app/components/ui/native-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#app/components/ui/select';
import { Switch } from '#app/components/ui/switch';
import { Textarea } from '#app/components/ui/textarea';
import { BrandIcon } from '#app/components/brand-icons';
import { SEGMENTED_CLASS, segmentClass } from '#app/lib/choice-class';
import { ADD_DESCRIBE_PATH } from '#app/lib/intake-hrefs';
import type { MacroShareBasis } from '#app/lib/macro-share-basis';
import { cn } from '#app/lib/utils';
import { Card, Group, Section, type SectionDef } from '../layout';

export const DEF: SectionDef = {
  id: 'controls',
  title: 'Controls and cards',
  intent:
    'Buttons, fields, switches, chips, the composer, cards, lists and empty panels, with the shared recipes. Look at them at full width and in the phone frame, light and dark.',
};

const RANGES = ['7 days', '30 days', '90 days'] as const;
const ANSWERS = ['Good', 'Fine', 'Tired', 'Hungry'] as const;

/** Sample rows for the list cards. The figures are typed here and stand for nothing. */
const FOODS = [
  { name: 'Greek yogurt', detail: '8:05 AM · 120 g · 4.3 g net carbs', kcal: '116' },
  { name: 'Blueberries', detail: '8:05 AM · 60 g · 7.2 g net carbs', kcal: '34' },
  { name: 'Walnuts', detail: '8:07 AM · 15 g · 1.1 g net carbs', kcal: '98' },
] as const;

function Row({ children }: { children: ReactNode }): ReactElement {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function RangeSwitch(): ReactElement {
  const [range, setRange] = useState<(typeof RANGES)[number]>('7 days');
  return (
    <fieldset aria-label="Range" className={SEGMENTED_CLASS}>
      {RANGES.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={range === option}
          onClick={() => setRange(option)}
          className={segmentClass(range === option)}
        >
          {option}
        </button>
      ))}
    </fieldset>
  );
}

function Chips({ size }: { size: 'md' | 'sm' }): ReactElement {
  const [answer, setAnswer] = useState<(typeof ANSWERS)[number]>('Fine');
  return (
    <Row>
      {ANSWERS.map((option) => (
        <ChoiceChip key={option} size={size} isPressed={answer === option} onClick={() => setAnswer(option)}>
          {option}
        </ChoiceChip>
      ))}
    </Row>
  );
}

function BasisToggle(): ReactElement {
  const [basis, setBasis] = useState<MacroShareBasis>('kcal');
  return <MacroBasisToggle basis={basis} onChange={setBasis} idPrefix="playground-basis" />;
}

function MealSelect({ isDisabled = false }: { isDisabled?: boolean }): ReactElement {
  return (
    <Select defaultValue="lunch" disabled={isDisabled}>
      <SelectTrigger className="w-40" aria-label="Meal">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="breakfast">Breakfast</SelectItem>
        <SelectItem value="lunch">Lunch</SelectItem>
        <SelectItem value="dinner">Dinner</SelectItem>
      </SelectContent>
    </Select>
  );
}

function FoodRows(): ReactElement[] {
  return FOODS.map((food) => (
    <li key={food.name}>
      <button type="button" className={cn(LIST_CARD_ROW_CLASS, LIST_CARD_ROW_LINK_CLASS)}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{food.name}</span>
          <span className="block text-xs text-muted-foreground">
            <Figures text={food.detail} />
          </span>
        </span>
        <span className={DATA_ROW_VALUE_CLASS}>{food.kcal}</span>
      </button>
    </li>
  ));
}

export default function ControlsSection(): ReactElement {
  return (
    <Section def={DEF}>
      <Group title="Controls">
        <Card
          state="controls-one-height"
          label="One row, one height: button, field, select and switch"
          reach="Open Insights (/trends): the metric select, the meal select and the range stand in one row."
          span={2}
        >
          <Row>
            <Button>Save</Button>
            <Button variant="outline">
              <BrandIcon name="download" />
              Download
            </Button>
            <Input className="w-40" defaultValue="Oat milk" aria-label="Food" />
            <MealSelect />
            <NativeSelect aria-label="Unit" defaultValue="g">
              <option value="g">grams</option>
              <option value="ml">millilitres</option>
            </NativeSelect>
            <RangeSwitch />
            <BasisToggle />
          </Row>
        </Card>
        <Card
          state="controls-button-variants"
          label="Button, every look, on and off"
          reach="Each look stands on some screen: Settings, Your account shows four of them."
          span={2}
        >
          <div className="space-y-3">
            {[false, true].map((isOff) => (
              <Row key={isOff ? 'off' : 'on'}>
                <Button disabled={isOff}>Default</Button>
                <Button disabled={isOff} variant="outline">
                  Outline
                </Button>
                <Button disabled={isOff} variant="secondary">
                  Secondary
                </Button>
                <Button disabled={isOff} variant="ghost">
                  Ghost
                </Button>
                <Button disabled={isOff} variant="picked">
                  Picked
                </Button>
                <Button disabled={isOff} variant="link">
                  Link
                </Button>
                <Button disabled={isOff} variant="destructive-outline">
                  Delete
                </Button>
                <Button disabled={isOff} variant="destructive">
                  Delete
                </Button>
              </Row>
            ))}
          </div>
        </Card>
        <Card
          state="controls-button-sizes"
          label="Button, the three steps, with words and as an icon"
          reach="Small in the rows of Your foods (/foods), default in a form, large as the one main action of a page."
        >
          <div className="space-y-3">
            <Row>
              <Button size="sm">
                <BrandIcon name="add" />
                Small
              </Button>
              <Button>
                <BrandIcon name="add" />
                Default
              </Button>
              <Button size="lg">
                <BrandIcon name="camera" />
                Large
              </Button>
            </Row>
            <Row>
              <Button size="icon-sm" variant="outline" aria-label="Edit">
                <BrandIcon name="edit" />
              </Button>
              <Button size="icon" variant="outline" aria-label="Edit">
                <BrandIcon name="edit" />
              </Button>
              <Button size="icon-lg" variant="outline" aria-label="Edit">
                <BrandIcon name="edit" />
              </Button>
            </Row>
          </div>
        </Card>
        <Card
          state="controls-choices"
          label="Chips, a switch and badges"
          reach="Open the daily check-in (/check-in) for the chips, and Settings, Notifications for the switch."
        >
          <div className="space-y-3">
            <Chips size="md" />
            <Chips size="sm" />
            <Row>
              <Badge>Admin</Badge>
              <Badge variant="secondary">AI estimated</Badge>
              <Badge variant="outline">Reference</Badge>
              <Badge variant="success">Low</Badge>
              <Badge variant="warning">Over</Badge>
              <Badge variant="destructive">Revoked</Badge>
              <span className={cn(CHIP_NEUTRAL, 'text-xs font-medium')}>25 g net carbs</span>
              <Switch aria-label="Reminders" defaultChecked />
              <Switch aria-label="Reminders" />
            </Row>
          </div>
        </Card>
        <Card
          state="controls-fields"
          label="Fields: filled, empty, wrong and off"
          reach="Open Settings, About you (/settings/profile), and save a height of 9."
          span={2}
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="controls-height">Height</Label>
              <Input id="controls-height" type="number" defaultValue="172" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="controls-name">Name</Label>
              <Input id="controls-name" placeholder="How we call you" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="controls-wrong">Height</Label>
              <Input id="controls-wrong" type="number" defaultValue="9" aria-invalid />
            </div>
            <div className="space-y-2">
              <Label htmlFor="controls-off">Email</Label>
              <Input id="controls-off" defaultValue="sam@example.com" disabled />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="controls-text">Note</Label>
              <Textarea id="controls-text" rows={3} placeholder="What was different today?" />
            </div>
            <div className="space-y-2">
              <Label>Meal</Label>
              <MealSelect />
            </div>
            <div className="space-y-2">
              <Label>Meal</Label>
              <MealSelect isDisabled />
            </div>
          </div>
        </Card>
      </Group>
      <Group title="Composer">
        <Card
          state="controls-composer-row"
          label="Composer, row layout: the photo button as wide as its words, then the field"
          reach="Open the diary (/diary) on a window of 1200 px or more: the pair stands at the right of the toolbar."
          span={2}
        >
          <IntakeComposer describeTo={ADD_DESCRIBE_PATH} layout="row" />
        </Card>
        <Card
          state="controls-composer-stacked"
          label="Composer, stacked layout, in a narrow column"
          reach="Open the diary (/diary) on a phone."
        >
          <div className="max-w-xs">
            <IntakeComposer describeTo={ADD_DESCRIBE_PATH} />
          </div>
        </Card>
      </Group>
      <Group title="Cards and lists">
        <Card
          state="controls-card"
          label="The one card, with a list inside it and stat tiles"
          reach="Open Overview (/dashboard) or Insights (/trends)."
        >
          <AppCard>
            <CardHeader>
              <CardTitle>Breakfast</CardTitle>
              <CardDescription>
                <Figures text="3 foods, 12.6 g net carbs and 248 kcal." />
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className={STAT_GRID_CLASS}>
                <StatTile label="Net carbs">
                  <p className={STAT_FIGURE_CLASS}>
                    12.6 <span className={STAT_UNIT_CLASS}>g</span>
                  </p>
                </StatTile>
                <StatTile label="Protein">
                  <p className={STAT_FIGURE_CLASS}>
                    14 <span className={STAT_UNIT_CLASS}>g</span>
                  </p>
                </StatTile>
                <StatTile label="Energy">
                  <p className={STAT_FIGURE_CLASS}>
                    248 <span className={STAT_UNIT_CLASS}>kcal</span>
                  </p>
                </StatTile>
              </div>
            </CardContent>
            <ul className={LIST_INSET_CLASS}>{FoodRows()}</ul>
          </AppCard>
        </Card>
        <Card
          state="controls-list-card"
          label="A list is one card with hairline rows"
          reach="Open Your foods (/foods) with three saved foods."
        >
          <div className="space-y-3">
            <SectionEyebrow>Recent foods</SectionEyebrow>
            <ul className={LIST_CARD_CLASS}>
              {FoodRows()}
              <li className={LIST_CARD_ROW_CLASS}>
                <IconTile name="pantry" />
                <span className="min-w-0 flex-1 text-sm font-medium">A row that goes nowhere</span>
                <Button size="sm" variant="outline">
                  Edit
                </Button>
              </li>
            </ul>
          </div>
        </Card>
      </Group>
      <Group title="Empty panels">
        <Card
          state="controls-empty-page"
          label="An empty page, about food: the plate, the main action and the second way"
          reach="Open the diary (/diary) on a new device, on a window of 1200 px or more."
          span={2}
        >
          <EmptyPanel
            variant="page"
            title="Log your first food"
            action={<IntakeComposer describeTo={ADD_DESCRIBE_PATH} layout="row" className="max-w-xl" />}
            secondary={
              <Button variant="link" className="px-0">
                Import a backup
              </Button>
            }
          >
            Point the camera at your plate, or type what you ate.
          </EmptyPanel>
        </Card>
        <Card
          state="controls-empty-page-icon"
          label="An empty page about something else: an icon tile and two buttons"
          reach="Open the pantry (/pantry) on a new device."
          span={2}
        >
          <EmptyPanel
            variant="page"
            icon="pantry"
            title="Your pantry is empty"
            action={
              <Button size="lg">
                <BrandIcon name="camera" />
                Photo
              </Button>
            }
            secondary={
              <Button size="lg" variant="outline">
                Type the list
              </Button>
            }
          >
            Photograph a shelf, and openplate keeps the list on this device.
          </EmptyPanel>
        </Card>
        <Card
          state="controls-empty-compact"
          label="An empty list inside a card"
          reach="Open Settings, AI agents (/settings/mcp) with no token."
        >
          <div className="space-y-3">
            <EmptyPanel icon="key">No token yet.</EmptyPanel>
            <EmptyPanel
              icon="shopping-list"
              title="Nothing to buy"
              action={
                <Button size="sm" variant="outline">
                  Add an item
                </Button>
              }
            >
              Items you add here are shared with your household.
            </EmptyPanel>
          </div>
        </Card>
      </Group>
    </Section>
  );
}

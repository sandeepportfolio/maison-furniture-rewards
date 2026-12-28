import type {ReactNode} from 'react';
import {Theme} from '@astryxdesign/core/theme';
import {AppShell} from '@astryxdesign/core/AppShell';
import {TopNav, TopNavHeading, TopNavItem} from '@astryxdesign/core/TopNav';
import {SideNav, SideNavItem, SideNavSection} from '@astryxdesign/core/SideNav';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Button} from '@astryxdesign/core/Button';
import {Kbd} from '@astryxdesign/core/Kbd';
import {Heading, Text} from '@astryxdesign/core/Text';
import {studioTheme} from './theme';

// Words in double braces are filled in by studio-assets/index.js: some for the page, some for each item.
const slot = (name: string) => `{{${name}}}`;
const In = ({children}: {children: ReactNode}) => <Theme theme={studioTheme} mode="light">{children}</Theme>;
const Glyph = ({name}: {name: string}) => <span className="glyph" aria-hidden="true">{slot(name)}</span>;

export const icons: Record<string, string> = {
  'isometric-glass': 'box', glass: 'app-window', 'dashboard-filters': 'sliders-horizontal', 'app-filters': 'smartphone', buttons: 'mouse-pointer-click',
  controls: 'toggle-right', loaders: 'loader', cards: 'wallet-cards', backgrounds: 'image', type: 'type', data: 'chart-column',
  slab: 'square', bright: 'sun', signal: 'activity', 'moving-icons': 'shapes', 'switch-icons': 'arrow-left-right',
  'soft-screens': 'smartphone', 'soft-controls': 'toggle-right', 'soft-cards': 'wallet-cards', 'soft-icons': 'shapes',
  '@ai': 'plug', '@any': 'layout-grid',
};

export const frame = (
  <In>
    <AppShell
      height="auto" variant="section" mobileNav={false}
      topNav={
        <TopNav
          label="Regent Studio"
          heading={<TopNavHeading logo={slot('mark')} heading="Regent Studio" headingHref="/studio" />}
          startContent={slot('roomitems')}
          centerContent={
            <form className="find-wide" role="search" action="{{home}}">
              <TextInput id="qw" htmlName="q" type="search" size="lg" width="100%" label="Search the library" isLabelHidden placeholder="{{searchhint}}" value="" onChange={() => {}} startIcon={<Glyph name="icon:search" />} autoComplete="off" hasSpellCheck={false} />
              <Kbd keys="/" />
            </form>
          }
          endContent={<>
            <TopNavItem label="Work" href="/studio#websites" />
            <TopNavItem label="Pricing" href="/studio#pricing" />
            <Button variant="primary" label="Book a call" href="/studio/book" />
          </>}
        />
      }
      sideNav={
        <SideNav footer={<SideNavItem label="Connect your AI tool" href="#ai" icon={<Glyph name="icon:@ai" />} />}>
          <SideNavSection title="Browse">{slot('sideitems')}</SideNavSection>
          <SideNavSection title="Try a color on every piece"><div id="sideTools" /></SideNavSection>
        </SideNav>
      }>
      {'{{BODY}}'}
    </AppShell>
  </In>
);

/** The words of the opening. The live piece and its sentence stay the page's own. */
export const intro = (
  <In>
    <div className="hello">
      <Heading level={1} type="display-1" textWrap="balance" color="inherit" id="openTitle">{slot('headline')}</Heading>
      <Text as="p" type="large" color="inherit" textWrap="pretty">{slot('lead')}</Text>
    </div>
  </In>
);
const STEPS = [['Pick a piece', 'Browse by kind, or search for what you need.'], ['Make it yours', 'Change the colors, the words and the speed.'], ['Copy and paste', 'Into Claude, Cursor or your own code.']];
export const steps = (
  <In>
    <ol className="steps3" aria-label="How it works">
      {STEPS.map(([title, text], i) => (
        <li key={title}><span className="n" aria-hidden="true">{i + 1}</span><div><Text as="p" weight="semibold">{title}</Text><Text as="p" color="secondary">{text}</Text></div></li>
      ))}
    </ol>
  </In>
);
export const side = <In><SideNavItem label="{{label}}" href="{{href}}" icon={<Glyph name="icon" />} endContent={<Text color="secondary" hasTabularNumbers>{slot('count')}</Text>} /></In>;
export const room = (on: boolean) => <In><TopNavItem label="{{label}}" href="{{href}}" isSelected={on} /></In>;

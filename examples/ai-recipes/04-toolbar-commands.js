import { CommandRegistry, Panel, ShortcutManager, Toolbar } from "../../src/ui/all.js";

export function createCommandToolbar(container, project) {
  const commands = new CommandRegistry({
    contextProvider: {
      getContext: () => ({ project }),
      events: project.events
    }
  });

  commands.register("project.save", {
    label: "Save",
    shortcut: "Ctrl+S",
    allowShortcutInTextInput: true,
    enabled: context => context.project.isDirty(),
    run: context => context.project.save()
  });

  const toolbar = new Toolbar({ name: "projectToolbar", commands })
    .addCommand("project.save");
  const screen = new Panel(container, { name: "projectScreen" }).add(toolbar);

  // Route only keys from this screen, including its child editors.
  const shortcuts = new ShortcutManager({ commands, target: screen.element });
  shortcuts.bindCommands();

  return {
    commands,
    screen,
    destroy() {
      shortcuts.destroy();
      screen.destroy();
      commands.destroy();
    }
  };
}

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

import { cn } from "../../lib/utils";

const Tabs = TabsPrimitive.Root;

/** `linea` = segundo nivel (dentro de una pantalla que ya tiene pestañas): texto con una raya bajo la activa. */
export type TabsVariante = "pildora" | "linea";
const VarianteTabs = React.createContext<TabsVariante>("pildora");

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { readonly variante?: TabsVariante }
>(({ className, variante = "pildora", ...props }, ref) => (
  <VarianteTabs.Provider value={variante}>
    <TabsPrimitive.List
      ref={ref}
      className={cn("tabs [&.flex-wrap]:overflow-visible", variante === "linea" && "tabs-linea", className)}
      {...props}
    />
  </VarianteTabs.Provider>
));
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => {
  const linea = React.useContext(VarianteTabs) === "linea";
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn("tab shrink-0 disabled:opacity-50", !linea && "data-[state=active]:bg-primary data-[state=active]:text-white", className)}
      {...props}
    />
  );
});
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn("mt-0", className)}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent };

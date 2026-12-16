// an error the engine makes (a read of a property of null), caught
try { (null as unknown as { x: number }).x; } catch { /* caught */ }

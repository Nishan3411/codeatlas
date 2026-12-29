# Call-graph ground truth

Small programs in four languages, written to be awkward: names that repeat across files, shadowing, re-exports,
inheritance, `super`, aliased imports, callbacks and receivers of unknown type.

Every line that contains a call to code in the fixture ends in a comment naming the true target:

    total = subtotal(items)  # -> shop/cart.py::subtotal

- `A | B`: either is correct at run time (dynamic dispatch).
- `-> external`: the line calls only the standard library or a third-party package. A repository edge here is wrong.
- `-> none`: the line looks like a call to repository code but is not one.

The target is the definition that an editor's "go to definition" should open. For a constructor it is the class. For a
receiver whose type cannot be known statically it is the method that runs. The labels were written by Claude (an AI
agent) while writing the fixtures and before the resolver was run on them. `../callgraph_eval.py` scores the resolver.

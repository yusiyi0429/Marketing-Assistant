import org.apache.jena.rdf.model.InfModel;
import org.apache.jena.rdf.model.Model;
import org.apache.jena.rdf.model.ModelFactory;
import org.apache.jena.rdf.model.Property;
import org.apache.jena.rdf.model.RDFNode;
import org.apache.jena.reasoner.Reasoner;
import org.apache.jena.riot.RDFDataMgr;

public class Compat {
  public static void main(String[] a) throws Exception {
    Model base = ModelFactory.createDefaultModel();
    for (String f : a) RDFDataMgr.read(base, f);
    Reasoner r = openllet.jena.PelletReasonerFactory.theInstance().create();
    InfModel m = ModelFactory.createInfModel(r, base);
    Property p = m.getProperty("https://example.org/bank-marketing#suitableFor");
    System.out.println("pairs=" + m.listStatements(null, p, (RDFNode) null).toList().size());
  }
}
